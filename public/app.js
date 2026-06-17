const { createApp, ref, reactive, computed, watch, onMounted, markRaw } = Vue;
const { ElMessage, ElMessageBox } = ElementPlus;

const CLIENT_PAGINATION_THRESHOLD = 1000;

const app = createApp({
  setup() {
    const activeTab = ref('config');
    const editingFieldIndex = ref(-1);
    const generating = ref(false);
    const loadingPage = ref(false);
    const paginationMode = ref('client');
    const serverTotalCount = ref(10000);

    const generatedData = ref([]);
    const currentPageData = ref([]);

    const generateCount = ref(100);
    const actualGeneratedCount = ref(0);
    const currentPage = ref(1);
    const pageSize = ref(20);
    const seed = ref(12345);
    const selectedTemplate = ref('');
    const fieldTypes = ref([]);
    const formats = ref([]);
    const templates = ref([]);

    const streamActive = ref(false);
    const streamTaskId = ref('');
    const streamProgress = ref(0);
    const streamGeneratedCount = ref(0);
    const streamChunkCount = ref(0);
    let streamEventSource = null;
    let streamStartTime = 0;

    const modelForm = reactive({
      name: '用户',
      fields: []
    });

    const currentField = computed(() => {
      if (editingFieldIndex.value >= 0 && editingFieldIndex.value < modelForm.fields.length) {
        return modelForm.fields[editingFieldIndex.value];
      }
      return null;
    });

    const hasDataToDisplay = computed(() => {
      if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
        return generatedData.value.length > 0;
      }
      return currentPageData.value.length > 0;
    });

    const hasDataToExport = computed(() => {
      if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
        return generatedData.value.length > 0;
      }
      return currentPageData.value.length > 0;
    });

    const displayTotalCount = computed(() => {
      if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
        return paginationMode.value === 'stream' ? Math.max(generatedData.value.length, generateCount.value) : generatedData.value.length;
      }
      return serverTotalCount.value;
    });

    const generateApiExample = computed(() => {
      return `// 请求 - 前端分页（一次性生成）
POST /api/generate
Content-Type: application/json

{
  "model": {
    "name": "${modelForm.name}",
    "fields": [...]
  },
  "count": 100,
  "seed": ${seed.value}
}

// 响应
{
  "success": true,
  "data": {
    "total": 100,
    "seed": ${seed.value},
    "data": [...]
  }
}`;
    });

    const pageApiExample = computed(() => {
      return `// 请求 - 后端分页（按需加载）
POST /api/generate/skip
Content-Type: application/json

{
  "model": {
    "name": "${modelForm.name}",
    "fields": [...]
  },
  "skip": 0,
  "limit": 20,
  "seed": ${seed.value},
  "total": 10000
}

// 响应
{
  "success": true,
  "data": {
    "data": [...],
    "total": 10000,
    "skip": 0,
    "limit": 20,
    "seed": ${seed.value}
  }
}`;
    });

    const streamApiExample = computed(() => {
      return `// 步骤1：启动生成任务
POST /api/subscribe/generate/start
Content-Type: application/json

{
  "model": {
    "name": "${modelForm.name}",
    "fields": [...]
  },
  "count": 100000,
  "seed": ${seed.value},
  "batchSize": 500
}

// 响应
{
  "success": true,
  "data": {
    "taskId": "task_xxx",
    "total": 100000,
    "seed": ${seed.value},
    "sseUrl": "/api/subscribe/generate/stream/task_xxx"
  }
}

// 步骤2：通过SSE订阅事件流
const es = new EventSource("/api/subscribe/generate/stream/task_xxx");
es.addEventListener("task:progress", e => console.log("进度:", JSON.parse(e.data)));
es.addEventListener("task:chunk", e => console.log("数据块:", JSON.parse(e.data)));
es.addEventListener("task:complete", e => { console.log("完成:", JSON.parse(e.data)); es.close(); });
es.addEventListener("task:error", e => console.error("错误:", JSON.parse(e.data)));

// 事件类型说明：
// - task:created: 任务创建成功
// - task:progress: 进度更新 { progress, generated, total }
// - task:chunk: 数据块 { chunk: [...], chunkIndex, generated }
// - task:complete: 全部完成 { total, seed, completedAt }
// - task:cancel: 任务被取消
// - task:error: 发生错误

// 步骤3（可选）：取消任务
POST /api/subscribe/generate/cancel/task_xxx`;
    });

    const getDefaultRule = (type) => {
      switch (type) {
        case 'string':
          return {
            format: null,
            pattern: null,
            minLength: 1,
            maxLength: 20,
            options: [],
            prefix: '',
            suffix: ''
          };
        case 'number':
          return {
            min: 0,
            max: 100,
            decimal: 0,
            step: 1
          };
        case 'boolean':
          return {
            probability: 0.5
          };
        case 'date':
          return {
            min: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19),
            max: new Date().toISOString().slice(0, 19),
            format: 'YYYY-MM-DD HH:mm:ss'
          };
        case 'enum':
          return {
            options: [],
            weights: []
          };
        default:
          return {};
      }
    };

    const addField = () => {
      const newField = {
        name: `field_${modelForm.fields.length + 1}`,
        label: `字段${modelForm.fields.length + 1}`,
        type: 'string',
        rule: getDefaultRule('string'),
        nullable: false,
        nullProbability: 0
      };
      modelForm.fields.push(newField);
      editingFieldIndex.value = modelForm.fields.length - 1;
      ElMessage.success('字段已添加');
    };

    const removeField = (index) => {
      ElMessageBox.confirm('确定要删除这个字段吗？', '提示', {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        type: 'warning'
      }).then(() => {
        modelForm.fields.splice(index, 1);
        if (editingFieldIndex.value >= modelForm.fields.length) {
          editingFieldIndex.value = modelForm.fields.length - 1;
        }
        ElMessage.success('字段已删除');
      }).catch(() => {});
    };

    const selectField = (index) => {
      editingFieldIndex.value = index;
    };

    const onTypeChange = (newType) => {
      if (currentField.value) {
        currentField.value.rule = getDefaultRule(newType);
      }
    };

    const getTypeIcon = (type) => {
      const icons = {
        string: '📝',
        number: '🔢',
        boolean: '✅',
        date: '📅',
        enum: '📋'
      };
      return icons[type] || '❓';
    };

    const getTypeLabel = (type) => {
      const labels = {
        string: '字符串',
        number: '数字',
        boolean: '布尔值',
        date: '日期',
        enum: '枚举'
      };
      return labels[type] || type;
    };

    const randomSeed = () => {
      seed.value = Math.floor(Math.random() * 999999999);
    };

    const formatCellValue = (value) => {
      if (value === null || value === undefined) {
        return 'null';
      }
      if (typeof value === 'boolean') {
        return value ? '是' : '否';
      }
      if (typeof value === 'number') {
        return value.toLocaleString();
      }
      return value;
    };

    const onPaginationModeChange = (mode) => {
      if (streamActive.value) {
        ElMessage.warning('流式任务进行中，请先取消或等待完成');
        paginationMode.value = 'stream';
        return;
      }

      generatedData.value = [];
      currentPageData.value = [];
      currentPage.value = 1;
      actualGeneratedCount.value = 0;
      streamProgress.value = 0;
      streamGeneratedCount.value = 0;
      streamChunkCount.value = 0;

      if ((mode === 'server' || mode === 'stream') && generateCount.value > CLIENT_PAGINATION_THRESHOLD) {
        serverTotalCount.value = generateCount.value;
      }
    };

    const getModeTagType = () => {
      switch (paginationMode.value) {
        case 'client': return 'success';
        case 'stream': return 'warning';
        case 'server': return 'primary';
        default: return 'info';
      }
    };

    const getModeLabel = () => {
      switch (paginationMode.value) {
        case 'client': return '前端分页模式';
        case 'stream': return '流式订阅模式';
        case 'server': return '后端分页模式';
        default: return paginationMode.value;
      }
    };

    const getEmptyDescription = () => {
      switch (paginationMode.value) {
        case 'stream': return '选择「流式订阅」模式后点击「生成数据」按钮开始流式生成';
        case 'server': return '点击「开始预览」按钮进入后端分页模式';
        default: return '点击「生成数据」按钮生成数据';
      }
    };

    const generateData = async () => {
      if (modelForm.fields.length === 0) {
        ElMessage.warning('请至少添加一个字段');
        return;
      }

      if (paginationMode.value === 'client') {
        await generateClientMode();
      } else if (paginationMode.value === 'stream') {
        await generateStreamMode();
      } else {
        await generateServerMode();
      }
    };

    const generateStreamMode = async () => {
      if (generateCount.value <= 0) {
        ElMessage.warning('请输入有效的数据数量');
        return;
      }

      if (streamActive.value) {
        ElMessage.warning('已有流式任务正在进行中');
        return;
      }

      try {
        streamStartTime = Date.now();
        generating.value = true;
        streamProgress.value = 0;
        streamGeneratedCount.value = 0;
        streamChunkCount.value = 0;
        generatedData.value = [];

        const startRes = await fetch('/api/subscribe/generate/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: modelForm,
            count: generateCount.value,
            seed: seed.value,
            batchSize: Math.max(50, Math.min(500, Math.floor(generateCount.value / 20)))
          })
        });

        const startResult = await startRes.json();
        if (!startResult.success) {
          throw new Error(startResult.error || '启动任务失败');
        }

        const { taskId, sseUrl, seed: actualSeed } = startResult.data;
        streamTaskId.value = taskId;
        seed.value = actualSeed;
        actualGeneratedCount.value = generateCount.value;

        streamActive.value = true;

        setupStreamEventSource(sseUrl, taskId);

        activeTab.value = 'preview';

      } catch (error) {
        ElMessage.error('启动流式任务失败：' + error.message);
        generating.value = false;
        streamActive.value = false;
      }
    };

    const setupStreamEventSource = (sseUrl, taskId) => {
      streamEventSource = new EventSource(sseUrl);

      streamEventSource.addEventListener('task:created', (e) => {
        const data = JSON.parse(e.data);
        console.log('[SSE] 任务创建:', data);
      });

      streamEventSource.addEventListener('task:progress', (e) => {
        const data = JSON.parse(e.data);
        streamProgress.value = data.progress;
        streamGeneratedCount.value = data.generated;
      });

      streamEventSource.addEventListener('task:chunk', (e) => {
        const data = JSON.parse(e.data);
        generatedData.value.push(...data.chunk);
        streamChunkCount.value = data.chunkIndex + 1;

        if (currentPage.value === 1 || generatedData.value.length <= pageSize.value) {
          updateCurrentPageData();
        }
      });

      streamEventSource.addEventListener('task:complete', (e) => {
        const data = JSON.parse(e.data);
        streamProgress.value = 100;
        streamGeneratedCount.value = data.total;
        streamActive.value = false;
        generating.value = false;
        actualGeneratedCount.value = data.total;

        if (data.seed !== undefined) {
          seed.value = data.seed;
        }

        updateCurrentPageData();
        cleanupStreamEventSource();

        const duration = ((Date.now() - streamStartTime) / 1000).toFixed(2);
        ElMessage.success(`流式生成完成！共 ${data.total.toLocaleString()} 条数据，耗时 ${duration}s`);
      });

      streamEventSource.addEventListener('task:cancel', (e) => {
        streamActive.value = false;
        generating.value = false;
        cleanupStreamEventSource();
        updateCurrentPageData();
        ElMessage.info(`任务已取消，已生成 ${generatedData.value.length.toLocaleString()} 条数据`);
      });

      streamEventSource.addEventListener('task:error', (e) => {
        const data = JSON.parse(e.data);
        streamActive.value = false;
        generating.value = false;
        cleanupStreamEventSource();
        updateCurrentPageData();
        ElMessage.error('生成出错：' + (data.error || '未知错误'));
      });

      streamEventSource.onerror = (err) => {
        console.error('[SSE] 连接错误:', err);
        if (!streamActive.value) {
          cleanupStreamEventSource();
        }
      };
    };

    const cleanupStreamEventSource = () => {
      if (streamEventSource) {
        streamEventSource.close();
        streamEventSource = null;
      }
    };

    const cancelStreamTask = async () => {
      if (!streamActive.value || !streamTaskId.value) return;

      try {
        await ElMessageBox.confirm(
          '确定要取消当前流式生成任务吗？已生成的数据会保留。',
          '取消任务',
          {
            confirmButtonText: '确定取消',
            cancelButtonText: '继续生成',
            type: 'warning'
          }
        );
      } catch {
        return;
      }

      try {
        await fetch(`/api/subscribe/generate/cancel/${streamTaskId.value}`, {
          method: 'POST'
        });
      } catch (error) {
        console.error('取消任务请求失败:', error);
      }
    };

    const generateClientMode = async () => {
      if (generateCount.value > CLIENT_PAGINATION_THRESHOLD) {
        try {
          await ElMessageBox.confirm(
            `当前要生成 ${generateCount.value.toLocaleString()} 条数据，这可能会占用大量浏览器内存。\n\n建议切换到「后端分页」模式以获得更好的性能。\n\n是否继续使用前端分页模式？`,
            '大数据量警告',
            {
              confirmButtonText: '继续生成',
              cancelButtonText: '切换到后端分页',
              type: 'warning',
              dangerouslyUseHTMLString: true
            }
          );
        } catch {
          paginationMode.value = 'server';
          serverTotalCount.value = generateCount.value;
          ElMessage.info('已切换到后端分页模式');
          return;
        }
      }

      generating.value = true;
      try {
        const startTime = Date.now();
        const response = await fetch('/api/generate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: modelForm,
            count: generateCount.value,
            seed: seed.value
          })
        });

        const result = await response.json();

        if (result.success) {
          generatedData.value = result.data.data;
          actualGeneratedCount.value = result.data.total;
          seed.value = result.data.seed;
          currentPage.value = 1;

          updateCurrentPageData();

          const duration = ((Date.now() - startTime) / 1000).toFixed(2);
          ElMessage.success(`成功生成 ${result.data.total.toLocaleString()} 条数据，耗时 ${duration}s`);
          activeTab.value = 'preview';
        } else {
          ElMessage.error(result.error || '生成失败');
        }
      } catch (error) {
        ElMessage.error('请求失败：' + error.message);
      } finally {
        generating.value = false;
      }
    };

    const generateServerMode = async () => {
      generating.value = true;
      currentPage.value = 1;
      try {
        await loadServerPage(1, pageSize.value);
        ElMessage.success(`后端分页模式已启动，总数据量：${serverTotalCount.value.toLocaleString()} 条`);
        activeTab.value = 'preview';
      } catch (error) {
        ElMessage.error('请求失败：' + error.message);
      } finally {
        generating.value = false;
      }
    };

    const loadServerPage = async (page, size) => {
      loadingPage.value = true;
      try {
        const skip = (page - 1) * size;
        const response = await fetch('/api/generate/skip', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: modelForm,
            skip: skip,
            limit: size,
            seed: seed.value,
            total: serverTotalCount.value
          })
        });

        const result = await response.json();

        if (result.success) {
          currentPageData.value = result.data.data;
          seed.value = result.data.seed;
        } else {
          throw new Error(result.error || '加载失败');
        }
      } finally {
        loadingPage.value = false;
      }
    };

    const updateCurrentPageData = () => {
      if (paginationMode.value === 'client') {
        const start = (currentPage.value - 1) * pageSize.value;
        const end = start + pageSize.value;
        currentPageData.value = generatedData.value.slice(start, end);
      }
    };

    const onPageChange = async (page) => {
      currentPage.value = page;

      if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
        updateCurrentPageData();
      } else {
        await loadServerPage(page, pageSize.value);
      }
    };

    const onPageSizeChange = async (size) => {
      const oldPageSize = pageSize.value;
      pageSize.value = size;

      if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
        const firstItemIndex = (currentPage.value - 1) * oldPageSize;
        currentPage.value = Math.floor(firstItemIndex / size) + 1;
        updateCurrentPageData();
      } else {
        currentPage.value = 1;
        await loadServerPage(1, size);
      }
    };

    const exportJSON = async () => {
      try {
        let exportCount, exportData;

        if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
          exportCount = generatedData.value.length;
          exportData = generatedData.value;
          if (paginationMode.value === 'stream' && streamActive.value) {
            ElMessage.warning('流式任务尚未完成，将仅导出已接收的数据');
          }
        } else {
          ElMessage.info(`正在生成 ${serverTotalCount.value.toLocaleString()} 条数据并导出，请稍候...`);
          exportCount = serverTotalCount.value;
          exportData = null;
        }

        const response = await fetch('/api/export/json', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: modelForm,
            count: exportCount,
            seed: seed.value,
            data: exportData
          })
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.error || '导出失败');
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${modelForm.name || 'data'}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        ElMessage.success(`JSON 导出成功，共 ${exportCount.toLocaleString()} 条数据`);
      } catch (error) {
        ElMessage.error('导出失败：' + error.message);
      }
    };

    const exportCSV = async () => {
      try {
        let exportCount, exportData;

        if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
          exportCount = generatedData.value.length;
          exportData = generatedData.value;
          if (paginationMode.value === 'stream' && streamActive.value) {
            ElMessage.warning('流式任务尚未完成，将仅导出已接收的数据');
          }
        } else {
          ElMessage.info(`正在生成 ${serverTotalCount.value.toLocaleString()} 条数据并导出，请稍候...`);
          exportCount = serverTotalCount.value;
          exportData = null;
        }

        const response = await fetch('/api/export/csv', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: modelForm,
            count: exportCount,
            seed: seed.value,
            data: exportData
          })
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.error || '导出失败');
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${modelForm.name || 'data'}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        ElMessage.success(`CSV 导出成功，共 ${exportCount.toLocaleString()} 条数据`);
      } catch (error) {
        ElMessage.error('导出失败：' + error.message);
      }
    };

    const applyTemplate = async (templateName) => {
      if (!templateName) return;

      const template = templates.value.find(t => t.name === templateName);
      if (template) {
        modelForm.name = template.label;
        modelForm.fields = JSON.parse(JSON.stringify(template.fields));
        editingFieldIndex.value = 0;
        ElMessage.success(`已应用模板：${template.label}`);
      }
    };

    const loadMeta = async () => {
      try {
        const [typesRes, templatesRes] = await Promise.all([
          fetch('/api/types'),
          fetch('/api/templates')
        ]);

        const typesData = await typesRes.json();
        const templatesData = await templatesRes.json();

        if (typesData.success) {
          fieldTypes.value = typesData.data.types;
          formats.value = typesData.data.formats;
        }

        if (templatesData.success) {
          templates.value = templatesData.data;
        }
      } catch (error) {
        console.error('加载元数据失败:', error);
      }
    };

    const initDefaultModel = () => {
      modelForm.fields = [
        {
          name: 'id',
          label: 'ID',
          type: 'number',
          rule: { min: 1, max: 99999, decimal: 0, step: 1 },
          nullable: false,
          nullProbability: 0
        },
        {
          name: 'name',
          label: '姓名',
          type: 'string',
          rule: { format: 'chineseName', pattern: null, minLength: 1, maxLength: 20, options: [], prefix: '', suffix: '' },
          nullable: false,
          nullProbability: 0
        },
        {
          name: 'email',
          label: '邮箱',
          type: 'string',
          rule: { format: 'email', pattern: null, minLength: 1, maxLength: 20, options: [], prefix: '', suffix: '' },
          nullable: false,
          nullProbability: 0
        },
        {
          name: 'phone',
          label: '手机号',
          type: 'string',
          rule: { format: 'phone', pattern: null, minLength: 1, maxLength: 20, options: [], prefix: '', suffix: '' },
          nullable: true,
          nullProbability: 0.1
        },
        {
          name: 'age',
          label: '年龄',
          type: 'number',
          rule: { min: 18, max: 65, decimal: 0, step: 1 },
          nullable: false,
          nullProbability: 0
        },
        {
          name: 'gender',
          label: '性别',
          type: 'enum',
          rule: { options: ['男', '女', '未知'], weights: [0.48, 0.48, 0.04] },
          nullable: false,
          nullProbability: 0
        },
        {
          name: 'status',
          label: '状态',
          type: 'boolean',
          rule: { probability: 0.85 },
          nullable: false,
          nullProbability: 0
        },
        {
          name: 'createdAt',
          label: '创建时间',
          type: 'date',
          rule: {
            min: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19),
            max: new Date().toISOString().slice(0, 19),
            format: 'YYYY-MM-DD HH:mm:ss'
          },
          nullable: false,
          nullProbability: 0
        }
      ];
      editingFieldIndex.value = 0;
    };

    watch(currentPage, () => {
      if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
        updateCurrentPageData();
      }
    });

    watch(pageSize, () => {
      if (paginationMode.value === 'client' || paginationMode.value === 'stream') {
        updateCurrentPageData();
      }
    });

    onMounted(() => {
      loadMeta();
      initDefaultModel();
    });

    return {
      activeTab,
      editingFieldIndex,
      generating,
      loadingPage,
      paginationMode,
      serverTotalCount,
      generatedData,
      currentPageData,
      generateCount,
      actualGeneratedCount,
      currentPage,
      pageSize,
      seed,
      selectedTemplate,
      fieldTypes,
      formats,
      templates,
      modelForm,
      currentField,
      hasDataToDisplay,
      hasDataToExport,
      displayTotalCount,
      generateApiExample,
      pageApiExample,
      streamApiExample,
      streamActive,
      streamTaskId,
      streamProgress,
      streamGeneratedCount,
      streamChunkCount,
      addField,
      removeField,
      selectField,
      onTypeChange,
      getTypeIcon,
      getTypeLabel,
      randomSeed,
      formatCellValue,
      onPaginationModeChange,
      generateData,
      cancelStreamTask,
      getModeTagType,
      getModeLabel,
      getEmptyDescription,
      onPageChange,
      onPageSizeChange,
      exportJSON,
      exportCSV,
      applyTemplate
    };
  }
});

for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component);
}

app.use(ElementPlus);
app.mount('#app');
