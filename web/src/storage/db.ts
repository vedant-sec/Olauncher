import { AppData, Goal, Action, Task } from '../types';

const GAMIFIED = new URLSearchParams(location.search).get('gamified') === '1';
const DB_NAME = GAMIFIED ? 'prism_constellation_db' : 'progress_mirror_db';
const DB_VERSION = 2;
const STORE_GOALS = 'goals';
const STORE_ACTIONS = 'actions';
const STORE_TASKS = 'tasks';
const LOCAL_STORAGE_KEY = GAMIFIED ? 'prism_constellation_fallback_data' : 'progress_mirror_fallback_data';

class Database {
  private dbPromise: Promise<IDBDatabase | null>;

  constructor() {
    this.dbPromise = this.initDB();
  }

  private initDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      console.warn('IndexedDB unavailable, falling back to localStorage');
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_GOALS)) {
          db.createObjectStore(STORE_GOALS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_ACTIONS)) {
          const actionStore = db.createObjectStore(STORE_ACTIONS, { keyPath: 'id' });
          actionStore.createIndex('goalId', 'goalId', { unique: false });
          actionStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_TASKS)) {
          const tasks = db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
          tasks.createIndex('goalId', 'goalId', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = (err) => {
        console.warn('IndexedDB open error, using localStorage fallback:', err);
        resolve(null);
      };
    });
  }

  private loadLocalStorage(): AppData {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw);
      }
    } catch (e) {
      console.error('Failed to parse localStorage:', e);
    }
    return { goals: [], actions: [], tasks: [] };
  }

  private saveLocalStorage(data: AppData): void {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.error('Failed to save to localStorage:', e);
    }
  }

  async loadData(): Promise<AppData> {
    const db = await this.dbPromise;
    if (!db) {
      return this.loadLocalStorage();
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([STORE_GOALS, STORE_ACTIONS, STORE_TASKS], 'readonly');
        const goalsStore = tx.objectStore(STORE_GOALS);
        const actionsStore = tx.objectStore(STORE_ACTIONS);

        const goalsReq = goalsStore.getAll();
        const actionsReq = actionsStore.getAll();
        const tasksReq = tx.objectStore(STORE_TASKS).getAll();

        tx.oncomplete = () => {
          resolve({
            goals: goalsReq.result || [],
            actions: actionsReq.result || [],
            tasks: tasksReq.result || [],
          });
        };

        tx.onerror = () => {
          console.warn('IndexedDB transaction error, falling back to localStorage');
          resolve(this.loadLocalStorage());
        };
      } catch (err) {
        console.warn('IndexedDB error, falling back to localStorage:', err);
        resolve(this.loadLocalStorage());
      }
    });
  }

  async saveGoal(goal: Goal): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      const data = this.loadLocalStorage();
      const idx = data.goals.findIndex((g) => g.id === goal.id);
      if (idx >= 0) data.goals[idx] = goal;
      else data.goals.push(goal);
      this.saveLocalStorage(data);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_GOALS], 'readwrite');
      tx.objectStore(STORE_GOALS).put(goal);
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }

  async saveAction(action: Action): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      const data = this.loadLocalStorage();
      const idx = data.actions.findIndex((a) => a.id === action.id);
      if (idx >= 0) data.actions[idx] = action;
      else data.actions.push(action);
      this.saveLocalStorage(data);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_ACTIONS], 'readwrite');
      tx.objectStore(STORE_ACTIONS).put(action);
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }

  async saveTask(task: Task): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      const data = this.loadLocalStorage();
      const tasks = data.tasks ?? (data.tasks = []);
      const idx = tasks.findIndex(t => t.id === task.id);
      if (idx >= 0) tasks[idx] = task;
      else tasks.push(task);
      this.saveLocalStorage(data);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TASKS, 'readwrite');
      tx.objectStore(STORE_TASKS).put(task);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteTask(id: string): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      const data = this.loadLocalStorage();
      data.tasks = (data.tasks ?? []).filter(t => t.id !== id).map(t => ({
        ...t, connectedTo: t.connectedTo?.filter(other => other !== id),
      }));
      this.saveLocalStorage(data);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TASKS, 'readwrite');
      const store = tx.objectStore(STORE_TASKS);
      store.delete(id);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const task = cursor.value as Task;
        if (task.connectedTo?.includes(id)) cursor.update({ ...task, connectedTo: task.connectedTo.filter(other => other !== id) });
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteAction(id: string): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      const data = this.loadLocalStorage();
      data.actions = data.actions.filter((a) => a.id !== id);
      this.saveLocalStorage(data);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_ACTIONS], 'readwrite');
      tx.objectStore(STORE_ACTIONS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }

  async deleteGoal(id: string): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      const data = this.loadLocalStorage();
      data.goals = data.goals.filter((g) => g.id !== id);
      data.goals = data.goals.map(goal => ({ ...goal, connectedTo: goal.connectedTo?.filter(other => other !== id) }));
      data.actions = data.actions.filter((a) => a.goalId !== id);
      data.tasks = (data.tasks ?? []).filter(t => t.goalId !== id);
      this.saveLocalStorage(data);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_GOALS, STORE_ACTIONS, STORE_TASKS], 'readwrite');
      const goalStore = tx.objectStore(STORE_GOALS);
      goalStore.delete(id);
      const goals = goalStore.openCursor();
      goals.onsuccess = () => {
        const cursor = goals.result;
        if (!cursor) return;
        const goal = cursor.value as Goal;
        if (goal.connectedTo?.includes(id)) cursor.update({ ...goal, connectedTo: goal.connectedTo.filter(other => other !== id) });
        cursor.continue();
      };
      const actionStore = tx.objectStore(STORE_ACTIONS);
      const index = actionStore.index('goalId');
      const req = index.openCursor(IDBKeyRange.only(id));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      const taskReq = tx.objectStore(STORE_TASKS).index('goalId').openCursor(IDBKeyRange.only(id));
      taskReq.onsuccess = () => {
        const cursor = taskReq.result;
        if (cursor) { cursor.delete(); cursor.continue(); }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }

  async clearAll(): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      localStorage.removeItem(LOCAL_STORAGE_KEY);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_GOALS, STORE_ACTIONS, STORE_TASKS], 'readwrite');
      tx.objectStore(STORE_GOALS).clear();
      tx.objectStore(STORE_ACTIONS).clear();
      tx.objectStore(STORE_TASKS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }

  async clearDemoData(): Promise<void> {
    const data = await this.loadData();
    const demoActionIds = new Set(data.actions.filter((a) => a.isDemo).map((a) => a.id));
    const demoGoalIds = new Set(data.goals.filter((g) => g.id.startsWith('demo-')).map((g) => g.id));

    const db = await this.dbPromise;
    if (!db) {
      data.actions = data.actions.filter((a) => !a.isDemo);
      data.goals = data.goals.filter((g) => !g.id.startsWith('demo-'));
      data.tasks = (data.tasks ?? []).filter(t => !demoGoalIds.has(t.goalId));
      this.saveLocalStorage(data);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_GOALS, STORE_ACTIONS, STORE_TASKS], 'readwrite');
      const gStore = tx.objectStore(STORE_GOALS);
      const aStore = tx.objectStore(STORE_ACTIONS);

      demoGoalIds.forEach((id) => gStore.delete(id));
      demoActionIds.forEach((id) => aStore.delete(id));
      const tStore = tx.objectStore(STORE_TASKS);
      (data.tasks ?? []).filter(t => demoGoalIds.has(t.goalId)).forEach(t => tStore.delete(t.id));

      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }

  async importData(data: AppData): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      this.saveLocalStorage(data);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_GOALS, STORE_ACTIONS, STORE_TASKS], 'readwrite');
      const gStore = tx.objectStore(STORE_GOALS);
      const aStore = tx.objectStore(STORE_ACTIONS);

      gStore.clear();
      aStore.clear();
      const tStore = tx.objectStore(STORE_TASKS);
      tStore.clear();

      data.goals.forEach((g) => gStore.put(g));
      data.actions.forEach((a) => aStore.put(a));
      (data.tasks ?? []).forEach(t => tStore.put(t));

      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }

  /** Adds records without removing existing ones (used for demo data). */
  async mergeData(data: AppData): Promise<void> {
    const db = await this.dbPromise;
    if (!db) {
      const current = this.loadLocalStorage();
      const goalIds = new Set(current.goals.map((g) => g.id));
      const actionIds = new Set(current.actions.map((a) => a.id));
      current.goals.push(...data.goals.filter((g) => !goalIds.has(g.id)));
      current.actions.push(...data.actions.filter((a) => !actionIds.has(a.id)));
      const taskIds = new Set((current.tasks ?? []).map(t => t.id));
      current.tasks = [...(current.tasks ?? []), ...(data.tasks ?? []).filter(t => !taskIds.has(t.id))];
      this.saveLocalStorage(current);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_GOALS, STORE_ACTIONS, STORE_TASKS], 'readwrite');
      const gStore = tx.objectStore(STORE_GOALS);
      const aStore = tx.objectStore(STORE_ACTIONS);

      data.goals.forEach((g) => gStore.put(g));
      data.actions.forEach((a) => aStore.put(a));
      (data.tasks ?? []).forEach(t => tx.objectStore(STORE_TASKS).put(t));

      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e);
    });
  }
}

export const db = new Database();
