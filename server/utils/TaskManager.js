const { EventEmitter } = require('events');

class TaskManager {
  constructor() {
    this.tasks = new Map();
    this.eventEmitter = new EventEmitter();
    this.eventEmitter.setMaxListeners(1000);
  }

  createTask(taskId, meta = {}) {
    const task = {
      id: taskId,
      status: 'pending',
      progress: 0,
      total: meta.total || 0,
      generated: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      meta,
      cancelled: false,
      completed: false,
      error: null
    };
    this.tasks.set(taskId, task);
    return task;
  }

  getTask(taskId) {
    return this.tasks.get(taskId);
  }

  updateProgress(taskId, generated, total) {
    const task = this.tasks.get(taskId);
    if (!task || task.cancelled) return false;

    task.generated = generated;
    task.total = total;
    task.progress = total > 0 ? Math.round((generated / total) * 100) : 0;
    task.status = 'running';
    task.updatedAt = Date.now();

    this.eventEmitter.emit(`task:${taskId}:progress`, {
      taskId,
      progress: task.progress,
      generated,
      total
    });

    return true;
  }

  sendChunk(taskId, chunk, chunkIndex) {
    const task = this.tasks.get(taskId);
    if (!task || task.cancelled) return false;

    this.eventEmitter.emit(`task:${taskId}:chunk`, {
      taskId,
      chunk,
      chunkIndex,
      generated: task.generated
    });

    return true;
  }

  completeTask(taskId) {
    const task = this.tasks.get(taskId);
    if (!task) return;

    task.status = 'completed';
    task.completed = true;
    task.progress = 100;
    task.updatedAt = Date.now();

    this.eventEmitter.emit(`task:${taskId}:complete`, {
      taskId,
      total: task.total,
      seed: task.meta.seed,
      completedAt: task.updatedAt
    });

    setTimeout(() => {
      this.tasks.delete(taskId);
      this.eventEmitter.removeAllListeners(`task:${taskId}:progress`);
      this.eventEmitter.removeAllListeners(`task:${taskId}:chunk`);
      this.eventEmitter.removeAllListeners(`task:${taskId}:complete`);
      this.eventEmitter.removeAllListeners(`task:${taskId}:error`);
    }, 60000);
  }

  failTask(taskId, error) {
    const task = this.tasks.get(taskId);
    if (!task) return;

    task.status = 'failed';
    task.error = error.message || String(error);
    task.updatedAt = Date.now();

    this.eventEmitter.emit(`task:${taskId}:error`, {
      taskId,
      error: task.error
    });

    setTimeout(() => {
      this.tasks.delete(taskId);
    }, 60000);
  }

  cancelTask(taskId) {
    const task = this.tasks.get(taskId);
    if (!task) return false;

    task.cancelled = true;
    task.status = 'cancelled';
    task.updatedAt = Date.now();

    this.eventEmitter.emit(`task:${taskId}:cancel`, {
      taskId
    });

    return true;
  }

  isCancelled(taskId) {
    const task = this.tasks.get(taskId);
    return task ? task.cancelled : true;
  }

  onProgress(taskId, handler) {
    this.eventEmitter.on(`task:${taskId}:progress`, handler);
    return () => this.eventEmitter.off(`task:${taskId}:progress`, handler);
  }

  onChunk(taskId, handler) {
    this.eventEmitter.on(`task:${taskId}:chunk`, handler);
    return () => this.eventEmitter.off(`task:${taskId}:chunk`, handler);
  }

  onComplete(taskId, handler) {
    this.eventEmitter.on(`task:${taskId}:complete`, handler);
    return () => this.eventEmitter.off(`task:${taskId}:complete`, handler);
  }

  onError(taskId, handler) {
    this.eventEmitter.on(`task:${taskId}:error`, handler);
    return () => this.eventEmitter.off(`task:${taskId}:error`, handler);
  }

  onCancel(taskId, handler) {
    this.eventEmitter.on(`task:${taskId}:cancel`, handler);
    return () => this.eventEmitter.off(`task:${taskId}:cancel`, handler);
  }

  listTasks() {
    return Array.from(this.tasks.values()).map(t => ({
      id: t.id,
      status: t.status,
      progress: t.progress,
      total: t.total,
      generated: t.generated,
      createdAt: t.createdAt
    }));
  }

  generateId() {
    return `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}

module.exports = new TaskManager();
