const express = require('express');
const router = express.Router();
const ModelParser = require('../models/ModelParser');
const DataGenerator = require('../generator/DataGenerator');
const taskManager = require('../utils/TaskManager');

const modelParser = new ModelParser();

const sseHeaders = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'Connection': 'keep-alive',
  'X-Accel-Buffering': 'no'
};

function sendSSE(res, event, data) {
  const dataStr = typeof data === 'string' ? data : JSON.stringify(data);
  res.write(`event: ${event}\n`);
  res.write(`data: ${dataStr}\n\n`);
}

function sendPing(res) {
  res.write(`: ping ${Date.now()}\n\n`);
}

router.post('/generate/start', (req, res) => {
  try {
    const { model, count = 100, seed, batchSize } = req.body;
    const parsedModel = modelParser.parse(model);

    const taskId = taskManager.generateId();
    const actualSeed = seed !== undefined ? seed : Date.now();

    taskManager.createTask(taskId, {
      model: parsedModel,
      total: count,
      seed: actualSeed,
      batchSize: batchSize || Math.max(50, Math.min(500, Math.floor(count / 20)))
    });

    res.json({
      success: true,
      data: {
        taskId,
        total: count,
        seed: actualSeed,
        sseUrl: `/api/subscribe/generate/stream/${taskId}`,
        cancelUrl: `/api/subscribe/generate/cancel/${taskId}`
      }
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: error.message
    });
  }
});

router.get('/generate/stream/:taskId', (req, res) => {
  const taskId = req.params.taskId;
  const task = taskManager.getTask(taskId);

  if (!task) {
    res.status(404).json({
      success: false,
      error: '任务不存在或已完成'
    });
    return;
  }

  res.writeHead(200, sseHeaders);
  res.flushHeaders();

  sendSSE(res, 'task:created', {
    taskId,
    status: task.status,
    total: task.total,
    seed: task.meta.seed,
    createdAt: task.createdAt
  });

  const cleanupFns = [];

  cleanupFns.push(taskManager.onProgress(taskId, (data) => {
    sendSSE(res, 'task:progress', data);
  }));

  cleanupFns.push(taskManager.onChunk(taskId, (data) => {
    sendSSE(res, 'task:chunk', data);
  }));

  cleanupFns.push(taskManager.onComplete(taskId, (data) => {
    sendSSE(res, 'task:complete', data);
    res.end();
    cleanupFns.forEach(fn => fn());
  }));

  cleanupFns.push(taskManager.onError(taskId, (data) => {
    sendSSE(res, 'task:error', data);
    res.end();
    cleanupFns.forEach(fn => fn());
  }));

  cleanupFns.push(taskManager.onCancel(taskId, (data) => {
    sendSSE(res, 'task:cancel', data);
    res.end();
    cleanupFns.forEach(fn => fn());
  }));

  const pingInterval = setInterval(() => {
    sendPing(res);
  }, 15000);

  req.on('close', () => {
    clearInterval(pingInterval);
    cleanupFns.forEach(fn => fn());
  });

  if (task.status === 'pending') {
    setImmediate(() => {
      startGeneration(taskId);
    });
  }
});

router.post('/generate/cancel/:taskId', (req, res) => {
  const taskId = req.params.taskId;
  const result = taskManager.cancelTask(taskId);

  res.json({
    success: true,
    data: {
      taskId,
      cancelled: result
    }
  });
});

router.get('/tasks', (req, res) => {
  res.json({
    success: true,
    data: taskManager.listTasks()
  });
});

router.get('/task/:taskId', (req, res) => {
  const task = taskManager.getTask(req.params.taskId);
  if (!task) {
    res.status(404).json({
      success: false,
      error: '任务不存在'
    });
    return;
  }

  res.json({
    success: true,
    data: {
      id: task.id,
      status: task.status,
      progress: task.progress,
      total: task.total,
      generated: task.generated,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt
    }
  });
});

async function startGeneration(taskId) {
  const task = taskManager.getTask(taskId);
  if (!task || task.cancelled) return;

  try {
    const { model, seed, batchSize, total } = task.meta;
    const generator = new DataGenerator(seed);

    await generator.generateStream(model, total, {
      batchSize,
      onProgress: (generated, total) => {
        taskManager.updateProgress(taskId, generated, total);
      },
      onChunk: (chunk, chunkIndex) => {
        taskManager.sendChunk(taskId, chunk, chunkIndex);
      },
      isCancelled: () => taskManager.isCancelled(taskId),
      yieldAfterBatch: true
    });

    taskManager.completeTask(taskId);
  } catch (error) {
    if (error.message === 'TASK_CANCELLED') {
      return;
    }
    taskManager.failTask(taskId, error);
  }
}

module.exports = router;
