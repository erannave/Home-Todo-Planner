// Constants
const STORAGE_KEY = "homeTodoPlannerPrefs";
const DEFAULT_INTERVAL_DAYS = 7;
const DEFAULT_CATEGORY_COLOR = "#6b7280";
const PRESET_COLORS = [
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#6b7280",
];
const LIGHT_CHART_COLORS = {
  accent: "#2563eb",
  accentFill: "rgba(37, 99, 235, 0.08)",
  reference: "#cbd5e1",
  grid: "#e2e8f0",
  text: "#64748b",
  surface: "#ffffff",
};
const DARK_CHART_COLORS = {
  accent: "#60a5fa",
  accentFill: "rgba(96, 165, 250, 0.12)",
  reference: "#64748b",
  grid: "#37475c",
  text: "#9fadc0",
  surface: "#1e293b",
};
// Also read by the inline script in index.html, which applies it before the first paint
const THEME_KEY = "homeTodoPlannerTheme";
const THEME_COLORS = { light: "#2563eb", dark: "#1e293b" };
const HISTORY_PREVIEW_COUNT = 20;
const TOAST_DURATION_MS = 3000;
const UNDO_DURATION_MS = 8000;
const ERROR_DURATION_MS = 5000;
const DAY_CHECK_INTERVAL_MS = 30 * 1000;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

function pluralize(n, unit) {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

function isDarkTheme() {
  return document.documentElement.dataset.theme === "dark";
}

function chartColors() {
  return isDarkTheme() ? DARK_CHART_COLORS : LIGHT_CHART_COLORS;
}

function styleCharts() {
  const colors = chartColors();
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = colors.text;
  Chart.defaults.borderColor = colors.grid;
}

function countChartOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: { legend: { display: false } },
    scales: {
      x: { grid: { display: false } },
      y: {
        beginAtZero: true,
        border: { display: false },
        ticks: { precision: 0, maxTicksLimit: 6 },
      },
    },
  };
}

// eslint-disable-next-line no-unused-vars -- used by Alpine.js via x-data="app()" in HTML
function app() {
  return {
    currentPage: "dashboard",
    darkTheme: false,
    tasks: [],
    categories: [],
    members: [],
    history: [],
    filterStatus: "all",
    filterCategory: "all",
    filterMember: "all",
    groupByCategory: true,
    completingTaskId: null,
    // True while a change is being sent, so a double click can't send it twice
    saving: false,
    // Reactive, so that the date in the header changes at midnight
    today: new Date().toDateString(),
    lastLoadId: 0,
    lastLoadTime: 0,
    selectedMemberId: "",
    customCompletionDate: "",
    showDatePicker: false,
    showTaskModal: false,
    showCategoryModal: false,
    showMemberModal: false,
    showPostponeModal: false,
    postponeDays: 7,
    editingTaskId: null,
    editingCategoryId: null,
    editingMemberId: null,
    taskForm: {
      name: "",
      notes: "",
      interval_days: DEFAULT_INTERVAL_DAYS,
      category_id: "",
      assigned_member_id: "",
      is_recurring: true,
      due_date: "",
      recurrence_type: "interval",
      recurrence_weekday: 1,
      recurrence_month_day: 1,
      was_completed: false,
    },
    categoryForm: { name: "", color: DEFAULT_CATEGORY_COLOR },
    memberForm: { name: "" },
    presetColors: PRESET_COLORS,
    // Loading and feedback state
    loading: false,
    loaded: false,
    loadingMessage: "",
    errorMessage: "",
    toast: { show: false, message: "", type: "success", undoId: null },
    toastTimer: null,

    // Confirm modal state
    confirmModal: {
      show: false,
      title: "",
      message: "",
      confirmText: "Delete",
      confirmClass: "bg-danger hover:bg-danger-dark",
      resolve: null,
    },

    // History page
    showAllHistory: false,
    weeklyStats: [],
    dayOfWeekStats: [],
    taskHealthStats: [],
    historyStatsLoading: false,
    weeklyChart: null,
    dayOfWeekChart: null,
    taskHealthChart: null,

    // With `undoId`, the ID of a history entry, the toast offers to delete it
    showToast(message, type = "success", undoId = null) {
      clearTimeout(this.toastTimer);
      this.toast = { show: true, message, type, undoId };
      this.toastTimer = setTimeout(
        () => {
          this.toast.show = false;
        },
        undoId ? UNDO_DURATION_MS : TOAST_DURATION_MS,
      );
    },

    async saveOnce(save) {
      if (this.saving) return;
      this.saving = true;
      try {
        await save();
      } finally {
        this.saving = false;
      }
    },

    showError(msg) {
      this.errorMessage = msg;
      setTimeout(() => {
        this.errorMessage = "";
      }, ERROR_DURATION_MS);
    },

    showConfirm(options = {}) {
      return new Promise((resolve) => {
        this.confirmModal = {
          show: true,
          title: options.title || "Confirm",
          message: options.message || "Are you sure?",
          confirmText: options.confirmText || "Delete",
          confirmClass:
            options.confirmClass || "bg-danger hover:bg-danger-dark",
          resolve,
        };
      });
    },

    handleConfirm(confirmed) {
      if (this.confirmModal.resolve) {
        this.confirmModal.resolve(confirmed);
      }
      this.confirmModal.show = false;
      this.confirmModal.resolve = null;
    },

    setDarkTheme(on) {
      this.applyTheme(on);
      try {
        localStorage.setItem(THEME_KEY, on ? "dark" : "light");
      } catch (e) {
        console.warn("Failed to save the theme:", e);
      }
    },

    applyTheme(on) {
      const theme = on ? "dark" : "light";
      this.darkTheme = on;
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="theme-color"]').content =
        THEME_COLORS[theme];
      // Charts are drawn with fixed colors
      if (this.currentPage === "history") this.renderCharts();
    },

    loadPreferences() {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const prefs = JSON.parse(saved);
          this.filterStatus = prefs.filterStatus || "all";
          this.filterCategory = prefs.filterCategory || "all";
          this.filterMember = prefs.filterMember || "all";
          this.groupByCategory = prefs.groupByCategory !== false;
        }
      } catch (e) {
        console.warn("Failed to load preferences:", e);
      }
    },

    savePreferences() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            filterStatus: this.filterStatus,
            filterCategory: this.filterCategory,
            filterMember: this.filterMember,
            groupByCategory: this.groupByCategory,
          }),
        );
      } catch (e) {
        console.warn("Failed to save preferences:", e);
      }
    },

    async init() {
      this.darkTheme = isDarkTheme();
      // Fires only for changes made in other tabs
      window.addEventListener("storage", (event) => {
        if (event.key === THEME_KEY) this.applyTheme(event.newValue === "dark");
      });
      this.loadPreferences();
      this.$watch("filterStatus", () => this.savePreferences());
      this.$watch("filterCategory", () => this.savePreferences());
      this.$watch("filterMember", () => this.savePreferences());
      this.$watch("groupByCategory", () => this.savePreferences());

      document.addEventListener("visibilitychange", () =>
        this.refreshInBackground(),
      );
      window.addEventListener("focus", () => this.refreshInBackground());
      setInterval(() => {
        const isNewDay = this.today !== new Date().toDateString();
        const isStale = Date.now() - this.lastLoadTime >= REFRESH_INTERVAL_MS;
        if (isNewDay || isStale) this.refreshInBackground();
      }, DAY_CHECK_INTERVAL_MS);

      await this.loadData();
    },

    // Picks up a new day and changes made on other devices
    async refreshInBackground() {
      // Returning to a tab fires both events; while saving, a load follows anyway
      if (document.hidden || this.saving || this.loading) return;
      await this.loadData({ silent: true });
      if (this.currentPage === "history") {
        await this.loadHistoryStats({ silent: true });
      }
    },

    async loadData({ silent = false } = {}) {
      const loadId = ++this.lastLoadId;
      this.today = new Date().toDateString();
      this.lastLoadTime = Date.now();
      this.loading = true;
      this.loadingMessage = silent ? "" : "Loading data...";
      try {
        const [tasksRes, categoriesRes, membersRes, historyRes] =
          await Promise.all([
            fetch("/api/tasks"),
            fetch("/api/categories"),
            fetch("/api/members"),
            fetch("/api/history"),
          ]);

        if (
          !tasksRes.ok ||
          !categoriesRes.ok ||
          !membersRes.ok ||
          !historyRes.ok
        ) {
          throw new Error("Failed to load data");
        }

        const [tasks, categories, members, history] = await Promise.all([
          tasksRes.json(),
          categoriesRes.json(),
          membersRes.json(),
          historyRes.json(),
        ]);
        // A newer load may have finished first
        if (loadId !== this.lastLoadId) return;

        this.tasks = tasks;
        this.categories = categories;
        this.members = members;
        this.history = history;
      } catch {
        // In the background, e.g. offline, the data on screen stays useful
        if (!silent && loadId === this.lastLoadId) {
          this.showError("Failed to load data. Please refresh the page.");
        }
      } finally {
        if (loadId === this.lastLoadId) {
          this.loading = false;
          this.loaded = true;
          this.loadingMessage = "";
        }
      }
    },

    get uniqueCategories() {
      return [
        ...new Set(
          this.tasks.filter((t) => t.category_name).map((t) => t.category_name),
        ),
      ].sort();
    },

    get taskStats() {
      const stats = {
        actionNeeded: 0,
        upcoming: 0,
        done: 0,
        total: this.tasks.length,
      };
      for (const task of this.tasks) {
        if (this.needsAction(task)) stats.actionNeeded++;
        else if (task.status === "upcoming") stats.upcoming++;
        else stats.done++;
      }
      return stats;
    },

    get filteredTasks() {
      let filtered = this.tasks;
      if (this.filterStatus !== "all") {
        if (this.filterStatus === "action-needed") {
          filtered = filtered.filter((t) => this.needsAction(t));
        } else {
          filtered = filtered.filter((t) => t.status === this.filterStatus);
        }
      }
      if (this.filterCategory !== "all") {
        filtered = filtered.filter(
          (t) => t.category_name === this.filterCategory,
        );
      }
      if (this.filterMember !== "all") {
        if (this.filterMember === "unassigned") {
          filtered = filtered.filter((t) => !t.assigned_member_id);
        } else {
          filtered = filtered.filter(
            (t) => t.assigned_member_id === parseInt(this.filterMember, 10),
          );
        }
      }
      return filtered.sort((a, b) => {
        const order = { overdue: 0, pending: 1, upcoming: 2, done: 3 };
        return (
          order[a.status] - order[b.status] || this.dueTime(a) - this.dueTime(b)
        );
      });
    },

    get todayLabel() {
      return new Date(this.today).toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
    },

    // Without grouping, all tasks form a single group that has no heading
    get taskGroups() {
      const tasks = this.filteredTasks;
      if (!this.groupByCategory) {
        return tasks.length ? [{ id: "all", tasks }] : [];
      }

      const groups = new Map();
      for (const task of tasks) {
        const key = task.category_id || "uncategorized";
        if (!groups.has(key)) {
          groups.set(key, {
            id: key,
            name: task.category_name || "No Category",
            color: task.category_color || "#6b7280",
            tasks: [],
          });
        }
        groups.get(key).tasks.push(task);
      }

      return Array.from(groups.values()).sort((a, b) => {
        if (a.id === "uncategorized") return 1;
        if (b.id === "uncategorized") return -1;
        return a.name.localeCompare(b.name);
      });
    },

    // Undated tasks sort after every dated one
    dueTime(task) {
      if (!task.is_recurring && !task.due_date) return Number.MAX_SAFE_INTEGER;
      return new Date(task.next_due).setHours(0, 0, 0, 0);
    },

    needsAction(task) {
      return ["overdue", "pending"].includes(task.status);
    },

    getStatusText(task) {
      if (task.status === "overdue") {
        const days = -this.getDaysUntilDue(task);
        return days > 0 ? `Overdue by ${pluralize(days, "day")}` : "Overdue";
      }
      if (!task.is_recurring && !task.due_date) return "No due date";
      if (task.status === "done") {
        return `Next ${this.formatDate(task.next_due)}`;
      }
      return `Due ${this.formatDate(task.is_recurring ? task.next_due : task.due_date)}`;
    },

    recurrenceText(task) {
      if (!task.is_recurring) return "One-time";
      const n = task.interval_days || 1;
      if (task.recurrence_type === "weekly") {
        const days = [
          "Sunday",
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
        ];
        const dayName = days[task.recurrence_day] ?? "";
        return n === 1
          ? `Weekly on ${dayName}`
          : `Every ${n} weeks on ${dayName}`;
      }
      if (task.recurrence_type === "monthly") {
        const day = task.recurrence_day;
        const ordinal = this.ordinalSuffix(day);
        return n === 1
          ? `Monthly on the ${day}${ordinal}`
          : `Every ${n} months on the ${day}${ordinal}`;
      }
      return n === 1 ? "Every day" : `Every ${n} days`;
    },

    ordinalSuffix(n) {
      const tens = n % 100;
      if (tens >= 11 && tens <= 13) return "th";
      switch (n % 10) {
        case 1:
          return "st";
        case 2:
          return "nd";
        case 3:
          return "rd";
        default:
          return "th";
      }
    },

    getStatusForDay(task, daysFromToday) {
      const MS_PER_DAY = 1000 * 60 * 60 * 24;

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const targetDate = new Date(today);
      targetDate.setDate(targetDate.getDate() + daysFromToday);

      // Non-recurring tasks without due date are always overdue
      if (!task.is_recurring && !task.due_date) return "overdue";

      // Determine reference date (due_date for non-recurring, next_due for recurring)
      const referenceDate = new Date(
        task.is_recurring ? task.next_due : task.due_date,
      );
      referenceDate.setHours(0, 0, 0, 0);

      const daysUntilDue = Math.ceil((referenceDate - targetDate) / MS_PER_DAY);

      if (daysUntilDue > 0) return "done";
      if (daysUntilDue === 0) return "pending";
      return "overdue";
    },

    getDaysUntilDue(task) {
      const MS_PER_DAY = 1000 * 60 * 60 * 24;
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      // Non-recurring tasks without due date
      if (!task.is_recurring && !task.due_date) {
        return 0; // Show only today (overdue)
      }

      // Determine reference date (due_date for non-recurring, next_due for recurring)
      const referenceDate = new Date(
        task.is_recurring ? task.next_due : task.due_date,
      );
      referenceDate.setHours(0, 0, 0, 0);

      const daysUntilDue = Math.ceil((referenceDate - today) / MS_PER_DAY);
      return daysUntilDue;
    },

    get8DayPreview(task) {
      const weekdays = ["S", "M", "T", "W", "T", "F", "S"];
      const today = new Date();

      // Calculate how many days to show
      const daysUntilDue = this.getDaysUntilDue(task);

      // Nothing to count down to when the task is already due or has no date
      if (daysUntilDue <= 0) return [];

      // Show up to the due date (inclusive), with a maximum of 8 days
      const numDays = Math.min(daysUntilDue + 1, 8);

      return Array.from({ length: numDays }, (_, i) => {
        const date = new Date(today);
        date.setDate(date.getDate() + i);
        return {
          day: i,
          status: this.getStatusForDay(task, i),
          isToday: i === 0,
          weekday: weekdays[date.getDay()],
        };
      });
    },

    formatDate(dateStr) {
      const date = new Date(dateStr);
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const targetDay = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
      );
      const diffDays = Math.ceil((targetDay - today) / (1000 * 60 * 60 * 24));
      if (diffDays === 0) return "today";
      if (diffDays === 1) return "tomorrow";
      if (diffDays === -1) return "yesterday";
      if (diffDays < -1) return `${Math.abs(diffDays)} days ago`;
      if (diffDays < 7) return `in ${diffDays} days`;
      return this.formatShortDate(date);
    },

    formatShortDate(date) {
      const sameYear = date.getFullYear() === new Date().getFullYear();
      return date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: sameYear ? undefined : "numeric",
      });
    },

    formatDays(n) {
      return pluralize(n, "day");
    },

    formatRelativeTime(dateStr) {
      const date = new Date(dateStr);
      const diffMs = Date.now() - date;
      const diffMins = Math.floor(diffMs / (1000 * 60));
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

      if (diffMins < 1) return "Just now";
      if (diffMins < 60) return `${pluralize(diffMins, "minute")} ago`;
      if (diffHours < 24) return `${pluralize(diffHours, "hour")} ago`;
      if (diffDays < 7) return `${pluralize(diffDays, "day")} ago`;
      return this.formatShortDate(date);
    },

    startCompleting(task) {
      this.stopCompleting();
      this.completingTaskId = task.id;
      this.selectedMemberId = String(task.assigned_member_id ?? "");
    },

    stopCompleting() {
      this.completingTaskId = null;
      this.selectedMemberId = "";
      this.customCompletionDate = "";
      this.showDatePicker = false;
    },

    async completeTask(id) {
      // The first click closes the form, so a late second one finds no task
      if (this.completingTaskId !== id) return;
      const body = { completed_by_member_id: this.selectedMemberId || null };
      if (this.customCompletionDate) {
        body.completed_at = this.customCompletionDate;
      }
      try {
        const res = await fetch(`/api/tasks/${id}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error("Failed to complete task");
        const { completion_id } = await res.json();
        this.showToast("Task marked as done!", "success", completion_id);

        // Fireworks animation
        if (typeof window.confetti === "function") {
          window.confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 },
          });
        }
      } catch {
        this.showToast("Failed to complete task", "error");
      }
      this.stopCompleting();
      await this.loadData();
    },

    async undoCompletion() {
      const id = this.toast.undoId;
      if (!id) return;
      try {
        const res = await fetch(`/api/history/${id}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Failed to undo");
        this.showToast("Completion undone");
      } catch {
        this.showToast("Failed to undo", "error");
      }
      await this.loadData();
      if (this.currentPage === "history") await this.loadHistoryStats();
    },

    openTaskModal() {
      this.editingTaskId = null;
      this.taskForm = {
        name: "",
        notes: "",
        interval_days: DEFAULT_INTERVAL_DAYS,
        category_id: "",
        assigned_member_id: "",
        is_recurring: true,
        due_date: "",
        recurrence_type: "interval",
        recurrence_weekday: 1,
        recurrence_month_day: 1,
        was_completed: false,
      };
      this.showTaskModal = true;
    },

    editTask(task) {
      this.editingTaskId = task.id;
      this.taskForm = {
        name: task.name,
        notes: task.notes || "",
        interval_days: task.interval_days || DEFAULT_INTERVAL_DAYS,
        category_id: task.category_id || "",
        assigned_member_id: task.assigned_member_id || "",
        is_recurring: !!task.is_recurring,
        due_date: task.due_date || "",
        recurrence_type: task.recurrence_type || "interval",
        recurrence_weekday:
          task.recurrence_type === "weekly" ? (task.recurrence_day ?? 1) : 1,
        recurrence_month_day:
          task.recurrence_type === "monthly" ? (task.recurrence_day ?? 1) : 1,
        was_completed: !!task.last_completed_at,
      };
      this.showTaskModal = true;
    },

    async saveTask() {
      if (!this.showTaskModal) return;
      const recurrenceType = this.taskForm.is_recurring
        ? this.taskForm.recurrence_type
        : "interval";
      const data = {
        name: this.taskForm.name,
        notes: this.taskForm.notes || null,
        interval_days: this.taskForm.is_recurring
          ? this.taskForm.interval_days
          : null,
        is_recurring: this.taskForm.is_recurring,
        due_date: this.taskForm.due_date || null,
        category_id: this.taskForm.category_id || null,
        assigned_member_id: this.taskForm.assigned_member_id || null,
        recurrence_type: recurrenceType,
        recurrence_day:
          {
            weekly: this.taskForm.recurrence_weekday,
            monthly: this.taskForm.recurrence_month_day,
          }[recurrenceType] ?? null,
      };
      try {
        const url = this.editingTaskId
          ? `/api/tasks/${this.editingTaskId}`
          : "/api/tasks";
        const method = this.editingTaskId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        if (!res.ok) throw new Error("Failed to save task");
        this.showToast(this.editingTaskId ? "Task updated!" : "Task created!");
        this.showTaskModal = false;
      } catch {
        this.showToast("Failed to save task", "error");
      }
      await this.loadData();
    },

    openPostponeModal() {
      this.postponeDays = 7;
      this.showPostponeModal = true;
    },

    async postponeAllTasks() {
      if (!this.showPostponeModal) return;
      const days = Number(this.postponeDays);
      if (!Number.isInteger(days) || days < 1) {
        this.showToast("Enter a whole number of days (1 or more)", "error");
        return;
      }
      try {
        const res = await fetch("/api/tasks/postpone-all", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ days }),
        });
        if (!res.ok) throw new Error("Failed to postpone tasks");
        this.showToast(
          `Postponed all tasks by ${days} day${days === 1 ? "" : "s"}`,
        );
        this.showPostponeModal = false;
      } catch {
        this.showToast("Failed to postpone tasks", "error");
      }
      await this.loadData();
    },

    async deleteTask(id) {
      const confirmed = await this.showConfirm({
        title: "Delete Task",
        message: "Are you sure you want to delete this task?",
        confirmText: "Delete",
      });
      if (!confirmed) return;
      try {
        const res = await fetch(`/api/tasks/${id}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Failed to delete task");
        this.showToast("Task deleted");
      } catch {
        this.showToast("Failed to delete task", "error");
      }
      await this.loadData();
    },

    openCategoryModal() {
      this.editingCategoryId = null;
      this.categoryForm = { name: "", color: DEFAULT_CATEGORY_COLOR };
      this.showCategoryModal = true;
    },

    editCategory(cat) {
      this.editingCategoryId = cat.id;
      this.categoryForm = {
        name: cat.name,
        color: cat.color || DEFAULT_CATEGORY_COLOR,
      };
      this.showCategoryModal = true;
    },

    async saveCategory() {
      if (!this.showCategoryModal) return;
      try {
        const url = this.editingCategoryId
          ? `/api/categories/${this.editingCategoryId}`
          : "/api/categories";
        const method = this.editingCategoryId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(this.categoryForm),
        });
        if (!res.ok) throw new Error("Failed to save category");
        this.showToast(
          this.editingCategoryId ? "Category updated!" : "Category created!",
        );
        this.showCategoryModal = false;
      } catch {
        this.showToast("Failed to save category", "error");
      }
      await this.loadData();
    },

    async deleteCategory(id) {
      const confirmed = await this.showConfirm({
        title: "Delete Category",
        message: "Are you sure you want to delete this category?",
        confirmText: "Delete",
      });
      if (!confirmed) return;
      try {
        const res = await fetch(`/api/categories/${id}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Failed to delete category");
        this.showToast("Category deleted");
      } catch {
        this.showToast("Failed to delete category", "error");
      }
      await this.loadData();
    },

    openMemberModal() {
      this.editingMemberId = null;
      this.memberForm = { name: "" };
      this.showMemberModal = true;
    },

    editMember(member) {
      this.editingMemberId = member.id;
      this.memberForm = { name: member.name };
      this.showMemberModal = true;
    },

    async saveMember() {
      if (!this.showMemberModal) return;
      try {
        const url = this.editingMemberId
          ? `/api/members/${this.editingMemberId}`
          : "/api/members";
        const method = this.editingMemberId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(this.memberForm),
        });
        if (!res.ok) throw new Error("Failed to save member");
        this.showToast(
          this.editingMemberId ? "Member updated!" : "Member added!",
        );
        this.showMemberModal = false;
      } catch {
        this.showToast("Failed to save member", "error");
      }
      await this.loadData();
    },

    async deleteMember(id) {
      const confirmed = await this.showConfirm({
        title: "Remove Member",
        message: "Are you sure you want to remove this member?",
        confirmText: "Remove",
      });
      if (!confirmed) return;
      try {
        const res = await fetch(`/api/members/${id}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Failed to remove member");
        this.showToast("Member removed");
      } catch {
        this.showToast("Failed to remove member", "error");
      }
      await this.loadData();
    },

    async deleteHistoryItem(id) {
      const confirmed = await this.showConfirm({
        title: "Delete History Entry",
        message: "Are you sure you want to delete this history entry?",
        confirmText: "Delete",
      });
      if (!confirmed) return;
      try {
        const res = await fetch(`/api/history/${id}`, { method: "DELETE" });
        if (!res.ok) throw new Error("Failed to delete history entry");
        this.showToast("History entry deleted");
      } catch {
        this.showToast("Failed to delete history entry", "error");
      }
      await this.loadData();
    },

    async clearHistory() {
      const confirmed = await this.showConfirm({
        title: "Clear All History",
        message:
          "This deletes every entry and cannot be undone. Due dates and finished one-time tasks stay as they are.",
        confirmText: "Clear All",
      });
      if (!confirmed) return;
      try {
        const res = await fetch("/api/history", { method: "DELETE" });
        if (!res.ok) throw new Error("Failed to clear history");
        this.showToast("History cleared");
      } catch {
        this.showToast("Failed to clear history", "error");
      }
      await this.loadData();
      await this.loadHistoryStats();
    },

    get visibleHistory() {
      return this.showAllHistory
        ? this.history
        : this.history.slice(0, HISTORY_PREVIEW_COUNT);
    },

    // Averages need at least two completions
    get healthChartStats() {
      return this.taskHealthStats.filter((s) => s.actual_average_days !== null);
    },

    // Replaces the numeric table columns on phones
    healthSummary(stat) {
      const target = `Target ${pluralize(stat.target_interval_days, "day")}`;
      if (stat.actual_average_days === null) return target;
      const parts = [target, `average ${stat.actual_average_days}`];
      if (stat.overdue_count > 0) {
        parts.push(
          `overdue ${stat.overdue_count}×, up to ${pluralize(stat.longest_overdue_days ?? 0, "day")}`,
        );
      }
      return parts.join(" · ");
    },

    async loadHistoryStats({ silent = false } = {}) {
      // The spinner replaces the charts, which would flicker in the background
      this.historyStatsLoading = !silent;
      try {
        const [weeklyRes, dayOfWeekRes, taskHealthRes] = await Promise.all([
          fetch("/api/history/stats/weekly"),
          fetch("/api/history/stats/day-of-week"),
          fetch("/api/history/stats/task-health"),
        ]);

        if (!weeklyRes.ok || !dayOfWeekRes.ok || !taskHealthRes.ok) {
          throw new Error("Failed to load history stats");
        }

        const weeklyData = await weeklyRes.json();
        const dayOfWeekData = await dayOfWeekRes.json();
        const taskHealthData = await taskHealthRes.json();

        this.weeklyStats = weeklyData.weeks;
        this.dayOfWeekStats = dayOfWeekData.days;
        this.taskHealthStats = taskHealthData.health;

        // Render charts after data is loaded (use nextTick to ensure DOM is ready)
        this.$nextTick(() => this.renderCharts());
      } catch {
        console.error("Failed to load history stats");
      } finally {
        this.historyStatsLoading = false;
      }
    },

    renderCharts() {
      styleCharts();
      this.renderWeeklyChart();
      this.renderDayOfWeekChart();
      this.renderTaskHealthChart();
    },

    renderWeeklyChart() {
      const canvas = document.getElementById("weeklyChart");
      if (!canvas || !this.weeklyStats.length) return;

      // Destroy existing chart if it exists
      if (this.weeklyChart) {
        this.weeklyChart.destroy();
      }

      const labels = this.weeklyStats.map((w) => {
        const date = new Date(w.week_start);
        return date.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        });
      });

      const data = this.weeklyStats.map((w) => w.count);

      const colors = chartColors();
      this.weeklyChart = new Chart(canvas, {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: "Completions",
              data,
              borderColor: colors.accent,
              borderWidth: 2,
              backgroundColor: colors.accentFill,
              fill: true,
              tension: 0.3,
              pointBackgroundColor: colors.accent,
              pointBorderColor: colors.surface,
              pointBorderWidth: 2,
              pointRadius: 4,
            },
          ],
        },
        options: countChartOptions(),
      });
    },

    renderTaskHealthChart() {
      const canvas = document.getElementById("taskHealthChart");
      if (!canvas || !this.taskHealthStats.length) return;

      if (this.taskHealthChart) {
        this.taskHealthChart.destroy();
      }

      const stats = this.healthChartStats;
      if (stats.length === 0) return;

      const bar = {
        borderRadius: 4,
        barThickness: 12,
        categoryPercentage: 0.7,
      };

      const colors = chartColors();
      this.taskHealthChart = new Chart(canvas, {
        type: "bar",
        data: {
          labels: stats.map((s) => s.task_name),
          datasets: [
            {
              ...bar,
              label: "Target",
              data: stats.map((s) => s.target_interval_days),
              backgroundColor: colors.reference,
            },
            {
              ...bar,
              label: "Actual average",
              data: stats.map((s) => s.actual_average_days),
              backgroundColor: colors.accent,
            },
          ],
        },
        options: {
          indexAxis: "y",
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", axis: "y", intersect: false },
          plugins: {
            legend: {
              align: "start",
              labels: {
                usePointStyle: true,
                pointStyle: "rectRounded",
                boxHeight: 8,
              },
            },
            tooltip: {
              callbacks: {
                label: (context) =>
                  `${context.dataset.label}: ${pluralize(context.parsed.x, "day")}`,
                footer: ([item]) =>
                  `Overdue completions: ${stats[item.dataIndex].overdue_count}`,
              },
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              border: { display: false },
              ticks: { precision: 0 },
              title: { display: true, text: "Days between completions" },
            },
            y: { grid: { display: false } },
          },
        },
      });
    },

    renderDayOfWeekChart() {
      const canvas = document.getElementById("dayOfWeekChart");
      if (!canvas || !this.dayOfWeekStats.length) return;

      // Destroy existing chart if it exists
      if (this.dayOfWeekChart) {
        this.dayOfWeekChart.destroy();
      }

      const labels = this.dayOfWeekStats.map((d) => d.name.substring(0, 3));
      const data = this.dayOfWeekStats.map((d) => d.count);

      const colors = chartColors();
      this.dayOfWeekChart = new Chart(canvas, {
        type: "bar",
        data: {
          labels,
          datasets: [
            {
              label: "Completions",
              data,
              backgroundColor: colors.accent,
              borderRadius: 4,
              maxBarThickness: 28,
            },
          ],
        },
        options: countChartOptions(),
      });
    },
  };
}
