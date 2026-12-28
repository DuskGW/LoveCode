const API_URL = '/backend/admin.php';

const state = {
  user: null,
  tab: 'dashboard',
  dashboard: null,
  shares: null,
  filters: { q: '', theme: '', status: '', sort: 'newest', page: 1, pageSize: 10 },
  selected: new Set(),
  settings: null,
  detail: null,
  loading: false
};

const TAB_META = {
  dashboard: { title: '概览', subtitle: '站点分享数据与运行状态' },
  shares: { title: '分享管理', subtitle: '查看、筛选和管理用户生成的分享' },
  settings: { title: '站点设置', subtitle: '首页入口、公告、维护模式与登录密码' },
  tools: { title: '数据维护', subtitle: '清理、导出备份与存储状态' }
};

const THEME_LABELS = { '': '标准', christmas: '圣诞限定', newyear: '元旦限定' };
const STATUS_LABELS = { active: '有效', paused: '已暂停', expired: '已过期' };
const BUBBLE_LABELS = { classic: '经典气泡', letter: '信笺磨砂', jelly: '水光果冻', starlit: '玻璃星河', memo: '手账纸签' };
const FONT_LABELS = { round: '清新圆体', serif: '优雅宋体', sans: '现代黑体', kai: '手写楷体' };
const ANIMATION_LABELS = { float: '飘升', fall: '飘落' };
const DENSITY_LABELS = { low: '稀疏', medium: '适中', high: '密集' };
const ACTION_LABELS = {
  login: '登录后台', logout: '退出登录', login_failed: '登录失败', update: '修改分享',
  bulk_delete: '批量删除', bulk_pause: '批量暂停', bulk_resume: '批量恢复', bulk_extend: '批量延长',
  cleanup: '清理数据', settings: '更新站点设置', change_password: '修改密码', export: '导出备份'
};
const ACTION_ICONS = {
  login: 'fa-sign-in', logout: 'fa-sign-out', login_failed: 'fa-exclamation-triangle', update: 'fa-pencil',
  bulk_delete: 'fa-trash', bulk_pause: 'fa-pause', bulk_resume: 'fa-play', bulk_extend: 'fa-clock-o',
  cleanup: 'fa-eraser', settings: 'fa-sliders', change_password: 'fa-key', export: 'fa-download'
};

function esc(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function pad2(n) { return String(n).padStart(2, '0'); }

function fmtDate(ms, withTime = true) {
  if (!ms) return '—';
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return '—';
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return withTime ? `${date} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : date;
}

function fmtDateTimeLocal(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtRelative(ms) {
  const diff = Date.now() - Number(ms || 0);
  if (!Number.isFinite(diff)) return '—';
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)} 天前`;
  return fmtDate(ms, false);
}

function fmtBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function themeBadge(theme) {
  const key = theme === 'christmas' || theme === 'newyear' ? theme : 'standard';
  return `<span class="badge badge-${key}">${THEME_LABELS[key]}</span>`;
}

function statusBadge(status) {
  return `<span class="badge badge-${esc(status)} badge-dot">${STATUS_LABELS[status] || esc(status)}</span>`;
}

function safeImageSrc(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) return `data:image/jpeg;base64,${raw.replace(/\s+/g, '')}`;
  return '';
}

function toast(message, tone = '') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = document.createElement('div');
  node.className = `toast ${tone}`.trim();
  node.textContent = message;
  root.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity .2s ease';
    setTimeout(() => node.remove(), 220);
  }, 2800);
}

async function request(action, payload = {}, options = {}) {
  const response = await fetch(API_URL, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Request': '1',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body: JSON.stringify({ action, ...payload })
  });
  let data = null;
  try { data = await response.json(); } catch {}
  if (response.status === 401 && !options.allow401) {
    showLoginView();
    const err = new Error((data && data.message) || '请先登录后台');
    err.code = 'UNAUTHORIZED';
    throw err;
  }
  if (!response.ok || !data || data.success === false) {
    const err = new Error((data && data.message) || `请求失败 (${response.status})`);
    err.status = response.status;
    throw err;
  }
  return data.data !== undefined ? data.data : data;
}

async function copyText(text, successMsg = '已复制') {
  const value = String(text || '');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
    } else {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(successMsg, 'success');
  } catch {
    toast('复制失败，请手动复制', 'error');
  }
}

function shareUrl(id) {
  return `${window.location.origin}/?id=${encodeURIComponent(id)}`;
}

/* ---------- 登录与框架 ---------- */
function showLoginView() {
  closeModal();
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
  const pw = document.getElementById('login-password');
  if (pw) pw.value = '';
  const err = document.getElementById('login-error');
  if (err) err.classList.add('hidden');
}

function enterApp(user) {
  state.user = user;
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  const nameEl = document.getElementById('admin-name');
  if (nameEl) nameEl.textContent = user.username || 'admin';
  const banner = document.getElementById('password-banner');
  if (banner) banner.classList.toggle('hidden', !user.mustChangePassword);
  switchTab('dashboard');
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const errorEl = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit');
  errorEl.classList.add('hidden');
  submitBtn.disabled = true;
  const label = submitBtn.querySelector('span');
  const oldLabel = label ? label.textContent : '';
  if (label) label.textContent = '登录中...';
  try {
    const data = await request('login', { username, password }, { allow401: true });
    enterApp(data);
  } catch (error) {
    errorEl.textContent = error.message || '登录失败';
    errorEl.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
    if (label) label.textContent = oldLabel;
  }
}

function closeMobileNav() {
  document.getElementById('app-view').classList.remove('nav-open');
}

function switchTab(tab) {
  if (!TAB_META[tab]) tab = 'dashboard';
  state.tab = tab;
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  const meta = TAB_META[tab];
  document.getElementById('page-title').textContent = meta.title;
  document.getElementById('page-subtitle').textContent = meta.subtitle;
  closeMobileNav();
  loadCurrentTab();
}

function loadCurrentTab() {
  if (state.tab === 'dashboard') return loadDashboard();
  if (state.tab === 'shares') return loadShares();
  if (state.tab === 'settings') return loadSettings();
  if (state.tab === 'tools') return loadTools();
  return Promise.resolve();
}

function renderLoading() {
  document.getElementById('view').innerHTML = '<div class="panel"><div class="table-empty">加载中...</div></div>';
}

function renderError(error) {
  if (error && error.code === 'UNAUTHORIZED') return;
  document.getElementById('view').innerHTML = `
    <div class="panel">
      <div class="table-empty">
        <p>${esc(error && error.message ? error.message : '加载失败')}</p>
        <button type="button" class="btn btn-ghost btn-sm" id="retry-load-btn">重新加载</button>
      </div>
    </div>
  `;
  const btn = document.getElementById('retry-load-btn');
  if (btn) btn.addEventListener('click', loadCurrentTab);
}

function statCard(label, value, foot, icon, tone = '') {
  return `
    <div class="stat-card" ${tone ? `data-tone="${tone}"` : ''}>
      <div class="stat-top">
        <span class="stat-label">${esc(label)}</span>
        <span class="stat-icon"><i class="fa ${icon}" aria-hidden="true"></i></span>
      </div>
      <div class="stat-value">${esc(value)}</div>
      <div class="stat-foot">${esc(foot)}</div>
    </div>
  `;
}

function activityList(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '<div class="empty-note">还没有操作记录</div>';
  }
  return `<div class="activity-list">${items.map(item => `
    <div class="activity-item">
      <span class="activity-icon"><i class="fa ${ACTION_ICONS[item.action] || 'fa-history'}" aria-hidden="true"></i></span>
      <div class="activity-text">
        <strong>${esc(ACTION_LABELS[item.action] || item.action)}${item.target ? ` · ${esc(item.target)}` : ''}</strong>
        <span>${esc(item.detail || '')}</span>
      </div>
      <span class="activity-time">${esc(fmtRelative(item.time))}</span>
    </div>
  `).join('')}</div>`;
}

/* ---------- 概览 ---------- */
async function loadDashboard() {
  renderLoading();
  try {
    const data = await request('dashboard');
    state.dashboard = data;
    renderDashboard(data);
  } catch (error) {
    renderError(error);
  }
}

function renderDashboard(data) {
  const s = data.stats;
  const maxDaily = Math.max(1, ...data.daily.map(d => d.count));
  const themes = s.themeCounts || { standard: 0, christmas: 0, newyear: 0 };
  const themeTotal = themes.standard + themes.christmas + themes.newyear;
  const pct = n => (themeTotal > 0 ? Math.round((n / themeTotal) * 100) : 0);
  const avgViews = s.total > 0 ? (s.totalViews / s.total).toFixed(1) : '0';
  const recentRows = (data.recentShares || []).map(item => `
    <tr>
      <td><button type="button" class="link-btn id-mono" data-detail-id="${esc(item.id)}">${esc(item.id)}</button></td>
      <td><div class="row-title">${esc(item.friendName)}</div><div class="row-sub">${esc(item.previewText || '暂无祝福语预览')}</div></td>
      <td>${themeBadge(item.theme)}</td>
      <td>${item.viewCount}</td>
      <td>${statusBadge(item.status)}</td>
      <td class="cell-time">${esc(fmtDate(item.createTime, false))}</td>
    </tr>
  `).join('');

  const topRows = (data.topShares || []).map((item, index) => `
    <tr>
      <td style="width:30px;color:var(--faint);font-weight:700;">${index + 1}</td>
      <td><button type="button" class="link-btn id-mono" data-detail-id="${esc(item.id)}">${esc(item.id)}</button></td>
      <td><div class="row-title">${esc(item.friendName)}</div></td>
      <td>${themeBadge(item.theme)}</td>
      <td><strong>${item.viewCount}</strong></td>
    </tr>
  `).join('');

  document.getElementById('view').innerHTML = `
    <div class="stat-grid">
      ${statCard('分享总数', s.total, `${s.todayNew} 条今日新增`, 'fa-paper-plane')}
      ${statCard('有效分享', s.active, `${s.paused} 条已暂停 · ${s.expired} 条已过期`, 'fa-check-circle', 'green')}
      ${statCard('累计浏览', s.totalViews, `平均每条 ${avgViews} 次`, 'fa-eye', 'amber')}
      ${statCard('存储占用', fmtBytes(data.storage.shareBytes), `${data.storage.shareFiles} 个分享文件`, 'fa-database', 'blue')}
    </div>

    <div class="mini-strip">
      <div class="mini-card"><span>今日新增</span><strong>${s.todayNew}</strong></div>
      <div class="mini-card"><span>3 天内到期</span><strong>${s.expiringSoon}</strong></div>
      <div class="mini-card"><span>带音乐分享</span><strong>${s.withMusic}</strong></div>
      <div class="mini-card"><span>带图片分享</span><strong>${s.withImages}</strong></div>
    </div>

    <div class="grid-2 section-gap">
      <div class="panel">
        <div class="panel-head">
          <div><h2>近 7 天新增分享</h2><p>按创建日期统计</p></div>
        </div>
        <div class="panel-body">
          <div class="chart-bars">
            ${data.daily.map(day => `
              <div class="bar-col">
                <span class="bar-val">${day.count}</span>
                <div class="bar-track"><div class="bar-fill ${day.count === 0 ? 'zero' : ''}" style="height:${Math.max(4, Math.round((day.count / maxDaily) * 100))}%"></div></div>
                <span class="bar-label">${esc(day.label)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div><h2>主题分布</h2><p>标准 / 圣诞限定 / 元旦限定</p></div>
        </div>
        <div class="panel-body">
          <div class="dist-bar">
            ${themeTotal > 0 ? `
              <div class="dist-seg dist-standard" style="width:${pct(themes.standard)}%"></div>
              <div class="dist-seg dist-christmas" style="width:${pct(themes.christmas)}%"></div>
              <div class="dist-seg dist-newyear" style="width:${pct(themes.newyear)}%"></div>
            ` : ''}
          </div>
          <div class="theme-list section-gap">
            <div class="theme-row"><span class="theme-row-label"><i class="dot dot-standard"></i>标准分享</span><strong>${themes.standard} 条 · ${pct(themes.standard)}%</strong></div>
            <div class="theme-row"><span class="theme-row-label"><i class="dot dot-christmas"></i>圣诞限定</span><strong>${themes.christmas} 条 · ${pct(themes.christmas)}%</strong></div>
            <div class="theme-row"><span class="theme-row-label"><i class="dot dot-newyear"></i>元旦限定</span><strong>${themes.newyear} 条 · ${pct(themes.newyear)}%</strong></div>
          </div>
        </div>
      </div>
    </div>

    <div class="grid-2 section-gap">
      <div class="panel">
        <div class="panel-head">
          <div><h2>最近生成的分享</h2><p>最新的 6 条记录</p></div>
          <button type="button" class="link-btn" data-goto-shares>查看全部 <i class="fa fa-arrow-right" aria-hidden="true"></i></button>
        </div>
        <div class="panel-body" style="padding-top:10px;">
          ${recentRows ? `<div class="table-wrap"><table class="data-table" style="min-width:620px;">
            <thead><tr><th>ID</th><th>称呼 / 预览</th><th>主题</th><th>浏览</th><th>状态</th><th>创建</th></tr></thead>
            <tbody>${recentRows}</tbody>
          </table></div>` : '<div class="empty-note">还没有用户生成分享</div>'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div><h2>浏览排行</h2><p>访问量靠前的分享</p></div>
        </div>
        <div class="panel-body" style="padding-top:10px;">
          ${topRows ? `<div class="table-wrap"><table class="data-table" style="min-width:360px;">
            <thead><tr><th></th><th>ID</th><th>称呼</th><th>主题</th><th>浏览</th></tr></thead>
            <tbody>${topRows}</tbody>
          </table></div>` : '<div class="empty-note">暂无浏览记录</div>'}
        </div>
      </div>
    </div>

    <div class="panel section-gap">
      <div class="panel-head">
        <div><h2>最近操作</h2><p>后台操作记录</p></div>
      </div>
      <div class="panel-body" style="padding-top:8px;">
        ${activityList(data.activity)}
      </div>
    </div>
  `;

  const view = document.getElementById('view');
  const goto = view.querySelector('[data-goto-shares]');
  if (goto) goto.addEventListener('click', () => switchTab('shares'));
}

/* ---------- 分享管理 ---------- */
async function loadShares(keepToolbar = false) {
  if (!keepToolbar) renderLoading();
  try {
    const data = await request('list', {
      q: state.filters.q,
      theme: state.filters.theme,
      status: state.filters.status,
      sort: state.filters.sort,
      page: state.filters.page,
      pageSize: state.filters.pageSize
    });
    state.shares = data;
    if (!keepToolbar) {
      renderShares();
    } else {
      renderSharesList();
    }
  } catch (error) {
    renderError(error);
  }
}

function renderShares() {
  const f = state.filters;
  document.getElementById('view').innerHTML = `
    <div class="toolbar">
      <div class="search-input">
        <i class="fa fa-search" aria-hidden="true"></i>
        <input id="share-search" type="search" placeholder="搜索 ID、称呼、祝福语、音乐..." value="${esc(f.q)}" autocomplete="off">
      </div>
      <select id="share-theme-filter" aria-label="按主题筛选">
        <option value="">全部主题</option>
        <option value="standard" ${f.theme === 'standard' ? 'selected' : ''}>标准</option>
        <option value="christmas" ${f.theme === 'christmas' ? 'selected' : ''}>圣诞限定</option>
        <option value="newyear" ${f.theme === 'newyear' ? 'selected' : ''}>元旦限定</option>
      </select>
      <select id="share-status-filter" aria-label="按状态筛选">
        <option value="">全部状态</option>
        <option value="active" ${f.status === 'active' ? 'selected' : ''}>有效</option>
        <option value="paused" ${f.status === 'paused' ? 'selected' : ''}>已暂停</option>
        <option value="expired" ${f.status === 'expired' ? 'selected' : ''}>已过期</option>
      </select>
      <select id="share-sort" aria-label="排序方式">
        <option value="newest" ${f.sort === 'newest' ? 'selected' : ''}>最新创建</option>
        <option value="oldest" ${f.sort === 'oldest' ? 'selected' : ''}>最早创建</option>
        <option value="views" ${f.sort === 'views' ? 'selected' : ''}>浏览最多</option>
        <option value="expireAsc" ${f.sort === 'expireAsc' ? 'selected' : ''}>最快到期</option>
        <option value="expireDesc" ${f.sort === 'expireDesc' ? 'selected' : ''}>最晚到期</option>
      </select>
      <button type="button" class="btn btn-ghost btn-sm" id="share-reset-btn"><i class="fa fa-eraser" aria-hidden="true"></i>重置</button>
      <button type="button" class="btn btn-ghost btn-sm" id="share-refresh-btn"><i class="fa fa-refresh" aria-hidden="true"></i>刷新</button>
    </div>
    <div id="shares-list-area"></div>
  `;

  const search = document.getElementById('share-search');
  let searchTimer = null;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filters.q = search.value.trim();
      state.filters.page = 1;
      state.selected.clear();
      loadShares(true);
    }, 320);
  });
  document.getElementById('share-theme-filter').addEventListener('change', (e) => {
    state.filters.theme = e.target.value;
    state.filters.page = 1;
    state.selected.clear();
    loadShares(true);
  });
  document.getElementById('share-status-filter').addEventListener('change', (e) => {
    state.filters.status = e.target.value;
    state.filters.page = 1;
    state.selected.clear();
    loadShares(true);
  });
  document.getElementById('share-sort').addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    state.filters.page = 1;
    loadShares(true);
  });
  document.getElementById('share-reset-btn').addEventListener('click', () => {
    state.filters = { ...state.filters, q: '', theme: '', status: '', sort: 'newest', page: 1 };
    state.selected.clear();
    loadShares();
  });
  document.getElementById('share-refresh-btn').addEventListener('click', () => loadShares(true));
  renderSharesList();
}

function renderSharesList() {
  const area = document.getElementById('shares-list-area');
  if (!area || !state.shares) return;
  const data = state.shares;
  const stats = data.stats;
  const total = data.total;
  const selectedCount = state.selected.size;
  const pageIds = data.items.map(item => item.id);
  const allChecked = pageIds.length > 0 && pageIds.every(id => state.selected.has(id));

  const rows = data.items.map(item => `
    <tr>
      <td class="check-col"><input type="checkbox" class="row-check" data-id="${esc(item.id)}" ${state.selected.has(item.id) ? 'checked' : ''} aria-label="选择 ${esc(item.id)}"></td>
      <td>
        <button type="button" class="link-btn id-mono" data-row-action="detail" data-id="${esc(item.id)}">${esc(item.id)}</button>
      </td>
      <td>
        <div class="row-title">${esc(item.friendName)}</div>
        <div class="row-sub">${esc(item.previewText || '暂无祝福语预览')}</div>
      </td>
      <td>${themeBadge(item.theme)}</td>
      <td>${item.viewCount}</td>
      <td>${statusBadge(item.status)}</td>
      <td class="cell-time">${esc(fmtDate(item.createTime, false))}<br>至 ${esc(fmtDate(item.expire, false))}</td>
      <td>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-row-action="detail" data-id="${esc(item.id)}">查看</button>
          ${item.status === 'paused'
            ? `<button type="button" class="btn btn-ghost btn-sm" data-row-action="resume" data-id="${esc(item.id)}">恢复</button>`
            : `<button type="button" class="btn btn-ghost btn-sm" data-row-action="pause" data-id="${esc(item.id)}">暂停</button>`}
          <button type="button" class="btn btn-danger btn-sm" data-row-action="delete" data-id="${esc(item.id)}">删除</button>
        </div>
      </td>
    </tr>
  `).join('');

  area.innerHTML = `
    <div class="list-summary">
      <span class="summary-chip">筛选结果 <strong>${stats.total}</strong> 条</span>
      <span class="summary-chip">有效 <strong>${stats.active}</strong></span>
      <span class="summary-chip">已暂停 <strong>${stats.paused}</strong></span>
      <span class="summary-chip">已过期 <strong>${stats.expired}</strong></span>
      <span class="summary-chip">累计浏览 <strong>${stats.totalViews}</strong></span>
    </div>

    ${selectedCount > 0 ? `
      <div class="bulk-bar">
        <span>已选择 <strong>${selectedCount}</strong> 条分享</span>
        <div class="btn-row">
          <button type="button" class="btn btn-ghost btn-sm" data-bulk="extend" data-days="7"><i class="fa fa-clock-o" aria-hidden="true"></i>延长 7 天</button>
          <button type="button" class="btn btn-ghost btn-sm" data-bulk="extend" data-days="30"><i class="fa fa-clock-o" aria-hidden="true"></i>延长 30 天</button>
          <button type="button" class="btn btn-ghost btn-sm" data-bulk="pause">暂停</button>
          <button type="button" class="btn btn-ghost btn-sm" data-bulk="resume">恢复</button>
          <button type="button" class="btn btn-danger btn-sm" data-bulk="delete">删除</button>
          <button type="button" class="btn btn-ghost btn-sm" data-bulk="clear">取消选择</button>
        </div>
      </div>
    ` : ''}

    <div class="panel">
      <div class="table-wrap">
        ${data.items.length ? `
          <table class="data-table" style="min-width:920px;">
            <thead>
              <tr>
                <th class="check-col"><input type="checkbox" id="shares-check-all" ${allChecked ? 'checked' : ''} aria-label="全选本页"></th>
                <th>ID</th>
                <th>称呼 / 预览</th>
                <th>主题</th>
                <th>浏览</th>
                <th>状态</th>
                <th>创建 / 到期</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        ` : '<div class="table-empty">没有符合条件的分享记录</div>'}
      </div>
      <div class="panel-body" style="padding-top:0;">
        <div class="pagination">
          <span>共 ${total} 条 · 第 ${data.page} / ${data.totalPages} 页</span>
          <div class="pagination-controls">
            <button type="button" class="btn btn-ghost btn-sm" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}><i class="fa fa-chevron-left" aria-hidden="true"></i>上一页</button>
            <button type="button" class="btn btn-ghost btn-sm" data-page="${data.page + 1}" ${data.page >= data.totalPages ? 'disabled' : ''}>下一页<i class="fa fa-chevron-right" aria-hidden="true"></i></button>
          </div>
        </div>
      </div>
    </div>
  `;
}

async function handleRowAction(action, id) {
  if (!id) return;
  if (action === 'detail') return openDetail(id);
  if (action === 'pause' || action === 'resume') {
    try {
      await request('update', { id, patch: { paused: action === 'pause' } });
      toast(action === 'pause' ? '已暂停该分享访问' : '已恢复该分享访问', 'success');
      loadShares(true);
    } catch (error) {
      toast(error.message, 'error');
    }
    return;
  }
  if (action === 'delete') {
    if (!window.confirm(`确认删除分享 #${id}？删除后该链接会立即失效。`)) return;
    try {
      await request('bulk', { op: 'delete', ids: [id] });
      state.selected.delete(id);
      toast('分享已删除', 'success');
      loadShares(true);
    } catch (error) {
      toast(error.message, 'error');
    }
  }
}

async function handleBulkAction(op, days) {
  const ids = Array.from(state.selected);
  if (!ids.length) return;
  if (op === 'clear') {
    state.selected.clear();
    renderSharesList();
    return;
  }
  if (op === 'delete' && !window.confirm(`确认删除选中的 ${ids.length} 条分享？删除后对应的链接会立即失效。`)) return;
  try {
    const payload = { op, ids };
    if (op === 'extend') payload.days = Number(days) || 7;
    const result = await request('bulk', payload);
    toast(`已处理 ${result.affected} 条${result.failed ? `，${result.failed} 条未处理` : ''}`, 'success');
    state.selected.clear();
    loadShares(true);
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ---------- 分享详情弹窗 ---------- */
function openModal(html) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true">${html}</div>`;
  root.classList.remove('hidden');
  root.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  const closeBtn = root.querySelector('[data-modal-close]');
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
}

function closeModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.classList.add('hidden');
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = '';
  document.body.style.overflow = '';
}

async function openDetail(id) {
  try {
    const detail = await request('detail', { id });
    state.detail = detail;
    renderDetailModal(detail);
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderDetailModal(detail) {
  const texts = Array.isArray(detail.floatTexts) ? detail.floatTexts : [];
  const images = Array.isArray(detail.images) ? detail.images.map(safeImageSrc).filter(Boolean) : [];
  const music = detail.music && typeof detail.music === 'object' ? detail.music : null;
  const link = shareUrl(detail.id);
  const tmp = document.createElement('div');
  tmp.textContent = detail.client || '';
  const clientText = tmp.innerHTML;

  openModal(`
    <div class="modal-head">
      <div>
        <h2>分享详情 <span class="id-mono">#${esc(detail.id)}</span> ${statusBadge(detail.status)}</h2>
        <p>创建于 ${esc(fmtDate(detail.createTime))} · 累计浏览 ${detail.viewCount} 次</p>
      </div>
      <button type="button" class="icon-btn" data-modal-close aria-label="关闭"><i class="fa fa-times" aria-hidden="true"></i></button>
    </div>
    <div class="modal-body">
      <div class="modal-section">
        <h3>分享链接</h3>
        <div class="share-link-row">
          <input id="detail-link-input" type="text" readonly value="${esc(link)}">
          <button type="button" class="btn btn-ghost btn-sm" id="detail-copy-link"><i class="fa fa-copy" aria-hidden="true"></i>复制</button>
          <a class="btn btn-ghost btn-sm" href="${esc(link)}" target="_blank" rel="noopener"><i class="fa fa-external-link" aria-hidden="true"></i>打开</a>
        </div>
      </div>

      <div class="modal-section">
        <h3>基础信息</h3>
        <div class="detail-grid">
          <div class="detail-item"><span>称呼</span><strong>${esc(detail.friendName)}</strong></div>
          <div class="detail-item"><span>主题</span><strong>${THEME_LABELS[detail.theme] || '标准'}</strong></div>
          <div class="detail-item"><span>状态</span><strong>${STATUS_LABELS[detail.status] || detail.status}</strong></div>
          <div class="detail-item"><span>到期</span><strong>${esc(fmtDate(detail.expire))}</strong></div>
          <div class="detail-item"><span>气泡</span><strong>${esc(BUBBLE_LABELS[detail.bubbleStyle] || detail.bubbleStyle)}</strong></div>
          <div class="detail-item"><span>字体</span><strong>${esc(FONT_LABELS[detail.selectedFont] || detail.selectedFont)}</strong></div>
          <div class="detail-item"><span>动画</span><strong>${esc(ANIMATION_LABELS[detail.selectedAnimation] || detail.selectedAnimation)}</strong></div>
          <div class="detail-item"><span>密度</span><strong>${esc(DENSITY_LABELS[detail.density] || detail.density)} · 速度 ${detail.duration}</strong></div>
          <div class="detail-item"><span>音乐</span><strong>${music ? `《${esc(music.name || '已选歌曲')}》${music.artist ? ` - ${esc(music.artist)}` : ''}${music.start !== undefined ? `（${music.start}s - ${music.end}s）` : ''}` : '无背景音乐'}</strong></div>
          <div class="detail-item"><span>客户端</span><strong>${clientText || '—'}</strong></div>
        </div>
      </div>

      ${texts.length ? `
        <div class="modal-section">
          <h3>祝福语（${texts.length} 条）</h3>
          <div class="text-chips">${texts.map(t => `<span class="text-chip">${esc(t)}</span>`).join('')}</div>
        </div>
      ` : ''}

      ${images.length ? `
        <div class="modal-section">
          <h3>图片（${images.length} 张）</h3>
          <div class="image-gallery">${images.map((src, i) => `<img src="${esc(src)}" alt="图片 ${i + 1}" loading="lazy">`).join('')}</div>
        </div>
      ` : ''}

      <div class="modal-section">
        <h3>编辑分享</h3>
        <form id="detail-edit-form" autocomplete="off">
          <div class="edit-form">
            <label class="field">
              <span>称呼</span>
              <input id="detail-friend-name" type="text" maxlength="30" value="${esc(detail.friendName)}">
            </label>
            <label class="field">
              <span>主题</span>
              <select id="detail-theme">
                <option value="" ${detail.theme === '' ? 'selected' : ''}>标准</option>
                <option value="christmas" ${detail.theme === 'christmas' ? 'selected' : ''}>圣诞限定</option>
                <option value="newyear" ${detail.theme === 'newyear' ? 'selected' : ''}>元旦限定</option>
              </select>
            </label>
            <label class="field">
              <span>到期时间</span>
              <input id="detail-expire" type="datetime-local" value="${esc(fmtDateTimeLocal(detail.expire))}">
            </label>
            <div class="field">
              <span>访问状态</span>
              <div class="toggle-row" style="padding:4px 0;border:0;">
                <div class="toggle-copy"><strong>暂停该分享</strong><span>开启后朋友打开链接会看到暂停提示</span></div>
                <label class="switch">
                  <input id="detail-paused" type="checkbox" ${detail.paused ? 'checked' : ''}>
                  <span class="switch-track"></span>
                </label>
              </div>
            </div>
            <label class="field field-full">
              <span>祝福语（每行一条）</span>
              <textarea id="detail-texts" rows="5">${esc(texts.join('\n'))}</textarea>
            </label>
          </div>
          <div class="edit-actions">
            <button type="submit" class="btn btn-primary"><i class="fa fa-save" aria-hidden="true"></i>保存修改</button>
            <button type="button" class="btn btn-ghost" data-detail-extend="7">延长 7 天</button>
            <button type="button" class="btn btn-ghost" data-detail-extend="30">延长 30 天</button>
            <span class="spacer"></span>
            <button type="button" class="btn btn-danger" id="detail-delete-btn"><i class="fa fa-trash" aria-hidden="true"></i>删除分享</button>
          </div>
        </form>
      </div>
    </div>
  `);

  const modal = document.getElementById('modal-root');
  const copyBtn = modal.querySelector('#detail-copy-link');
  if (copyBtn) copyBtn.addEventListener('click', () => copyText(link, '分享链接已复制'));

  const form = modal.querySelector('#detail-edit-form');
  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const friendName = modal.querySelector('#detail-friend-name').value.trim();
      const theme = modal.querySelector('#detail-theme').value;
      const expireRaw = modal.querySelector('#detail-expire').value;
      const paused = modal.querySelector('#detail-paused').checked;
      const lines = modal.querySelector('#detail-texts').value.split('\n').map(t => t.trim()).filter(Boolean);
      if (!lines.length) {
        toast('至少保留一条祝福语', 'error');
        return;
      }
      const expireMs = expireRaw ? new Date(expireRaw).getTime() : NaN;
      const patch = { friendName, theme, paused, floatTexts: lines };
      if (Number.isFinite(expireMs)) patch.expire = expireMs;
      try {
        await request('update', { id: detail.id, patch });
        toast('已保存修改', 'success');
        if (state.tab === 'shares') await loadShares(true);
        if (state.tab === 'dashboard') loadDashboard();
        await openDetail(detail.id);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  modal.querySelectorAll('[data-detail-extend]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const days = Number(btn.dataset.detailExtend);
      try {
        await request('update', { id: detail.id, patch: { extendDays: days } });
        toast(`已延长 ${days} 天`, 'success');
        if (state.tab === 'shares') await loadShares(true);
        await openDetail(detail.id);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });

  const delBtn = modal.querySelector('#detail-delete-btn');
  if (delBtn) {
    delBtn.addEventListener('click', async () => {
      if (!window.confirm(`确认删除分享 #${detail.id}？删除后链接立即失效。`)) return;
      try {
        await request('bulk', { op: 'delete', ids: [detail.id] });
        state.selected.delete(detail.id);
        closeModal();
        toast('分享已删除', 'success');
        if (state.tab === 'shares') loadShares(true);
        else loadDashboard();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }
}

/* ---------- 站点设置 ---------- */
async function loadSettings() {
  renderLoading();
  try {
    const data = await request('get-settings');
    state.settings = data;
    renderSettings(data);
  } catch (error) {
    renderError(error);
  }
}

function renderSettings(settings) {
  document.getElementById('view').innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div><h2>首页与站点设置</h2><p>保存后前台刷新即可生效</p></div>
      </div>
      <div class="panel-body">
        <form id="settings-form" autocomplete="off">
          <div class="form-grid">
            <label class="field">
              <span>浏览器标题</span>
              <input id="set-site-title" type="text" maxlength="60" value="${esc(settings.siteTitle || '')}">
              <span class="field-hint">显示在浏览器标签页上的站点标题</span>
            </label>
            <label class="field">
              <span>默认分享有效期（天）</span>
              <input id="set-expire-days" type="number" min="1" max="30" value="${Number(settings.defaultExpireDays) || 7}">
              <span class="field-hint">新生成分享默认保存 1 - 30 天</span>
            </label>
            <label class="field field-full">
              <span>首页公告</span>
              <textarea id="set-announcement" rows="3" maxlength="240" placeholder="留空则首页不显示公告">${esc(settings.announcement || '')}</textarea>
              <span class="field-hint">会以悬浮公告条显示在首页顶部，适合发布节日活动或站点通知</span>
            </label>
          </div>

          <div class="section-gap">
            <div class="toggle-row">
              <div class="toggle-copy">
                <strong>展示「圣诞限定」入口</strong>
                <span>首页显示圣诞限定入口，保留飘雪与文字圣诞树</span>
              </div>
              <label class="switch">
                <input id="set-show-christmas" type="checkbox" ${settings.showChristmas ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="toggle-row">
              <div class="toggle-copy">
                <strong>展示「元旦限定」入口</strong>
                <span>首页显示元旦限定入口，保留 2027 聚字与烟花</span>
              </div>
              <label class="switch">
                <input id="set-show-newyear" type="checkbox" ${settings.showNewYear ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="toggle-row">
              <div class="toggle-copy">
                <strong>开启维护模式</strong>
                <span>开启后首页展示维护提示并暂停生成新分享，已生成的分享链接仍可正常打开</span>
              </div>
              <label class="switch">
                <input id="set-maintenance" type="checkbox" ${settings.maintenance ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
          </div>

          <div class="form-grid section-gap">
            <label class="field field-full">
              <span>维护提示文案</span>
              <input id="set-maintenance-message" type="text" maxlength="200" value="${esc(settings.maintenanceMessage || '')}">
            </label>
          </div>

          <div class="btn-row section-gap">
            <button type="submit" class="btn btn-primary"><i class="fa fa-save" aria-hidden="true"></i>保存站点设置</button>
          </div>
        </form>
      </div>
    </div>

    <div class="panel section-gap">
      <div class="panel-head">
        <div><h2>修改后台密码</h2><p>${state.user && state.user.mustChangePassword ? '当前仍在使用初始密码，请尽快修改' : '定期更换密码更安全'}</p></div>
      </div>
      <div class="panel-body">
        <form id="password-form" autocomplete="off">
          <div class="form-grid">
            <label class="field field-full">
              <span>当前密码</span>
              <input id="pw-current" type="password" autocomplete="current-password" required>
            </label>
            <label class="field">
              <span>新密码</span>
              <input id="pw-new" type="password" autocomplete="new-password" minlength="8" required>
              <span class="field-hint">至少 8 位</span>
            </label>
            <label class="field">
              <span>确认新密码</span>
              <input id="pw-confirm" type="password" autocomplete="new-password" minlength="8" required>
            </label>
          </div>
          <div class="btn-row section-gap">
            <button type="submit" class="btn btn-primary"><i class="fa fa-key" aria-hidden="true"></i>更新密码</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const settingsForm = document.getElementById('settings-form');
  settingsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = {
      siteTitle: document.getElementById('set-site-title').value.trim(),
      announcement: document.getElementById('set-announcement').value.trim(),
      showChristmas: document.getElementById('set-show-christmas').checked,
      showNewYear: document.getElementById('set-show-newyear').checked,
      defaultExpireDays: Number(document.getElementById('set-expire-days').value) || 7,
      maintenance: document.getElementById('set-maintenance').checked,
      maintenanceMessage: document.getElementById('set-maintenance-message').value.trim()
    };
    try {
      const data = await request('save-settings', { settings: payload });
      state.settings = data;
      toast('站点设置已保存', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  const passwordForm = document.getElementById('password-form');
  passwordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const currentPassword = document.getElementById('pw-current').value;
    const newPassword = document.getElementById('pw-new').value;
    const confirmPassword = document.getElementById('pw-confirm').value;
    if (newPassword.length < 8) {
      toast('新密码至少需要 8 位', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast('两次输入的新密码不一致', 'error');
      return;
    }
    try {
      await request('change-password', { currentPassword, newPassword });
      toast('密码已更新，下次请使用新密码登录', 'success');
      passwordForm.reset();
      if (state.user) state.user.mustChangePassword = false;
      const banner = document.getElementById('password-banner');
      if (banner) banner.classList.add('hidden');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

/* ---------- 数据维护 ---------- */
async function loadTools() {
  renderLoading();
  try {
    const data = await request('dashboard');
    state.dashboard = data;
    renderTools(data);
  } catch (error) {
    renderError(error);
  }
}

function renderTools(data) {
  const st = data.storage || {};
  const diskText = st.diskFree === null || st.diskFree === undefined
    ? '按服务器实际情况'
    : `${fmtBytes(st.diskFree)} / ${fmtBytes(st.diskTotal)}`;
  document.getElementById('view').innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div><h2>存储状态</h2><p>backend/storage 与 backend/logs 目录统计</p></div>
      </div>
      <div class="panel-body">
        <div class="storage-list">
          <div class="storage-item"><span>分享文件</span><strong>${st.shareFiles || 0} 个 · ${fmtBytes(st.shareBytes)}</strong></div>
          <div class="storage-item"><span>存储目录总占用</span><strong>${st.storageFiles || 0} 个文件 · ${fmtBytes(st.storageBytes)}</strong></div>
          <div class="storage-item"><span>限流记录文件</span><strong>${st.rateFiles || 0} 个 · ${fmtBytes(st.rateBytes)}</strong></div>
          <div class="storage-item"><span>临时文件</span><strong>${st.tmpFiles || 0} 个 · ${fmtBytes(st.tmpBytes)}</strong></div>
          <div class="storage-item"><span>日志文件</span><strong>${st.logFiles || 0} 个 · ${fmtBytes(st.logBytes)}</strong></div>
          <div class="storage-item"><span>服务器磁盘剩余</span><strong>${esc(diskText)}</strong></div>
        </div>
      </div>
    </div>

    <div class="panel section-gap">
      <div class="panel-head">
        <div><h2>清理工具</h2><p>定期清理过期数据，释放存储空间</p></div>
      </div>
      <div class="panel-body">
        <div class="cleanup-grid">
          <div class="cleanup-card">
            <h3><i class="fa fa-clock-o" aria-hidden="true"></i> 清理过期分享</h3>
            <p>删除已经超过有效期的分享记录，释放存储空间。</p>
            <div><button type="button" class="btn btn-ghost btn-sm" data-cleanup="expired" data-confirm="确认清理全部已过期分享？该操作会删除对应记录。">清理过期分享</button></div>
          </div>
          <div class="cleanup-card">
            <h3><i class="fa fa-eraser" aria-hidden="true"></i> 清理限流与临时文件</h3>
            <p>清空 rate_limit_*.txt 限流记录与遗留临时文件，重置访问频率计数。</p>
            <div><button type="button" class="btn btn-ghost btn-sm" data-cleanup="runtime" data-confirm="确认清理限流记录与临时文件？">清理运行时文件</button></div>
          </div>
          <div class="cleanup-card">
            <h3><i class="fa fa-broom" aria-hidden="true"></i> 一键清理</h3>
            <p>同时清理过期分享、限流记录、遗留临时文件和错误日志。</p>
            <div><button type="button" class="btn btn-primary btn-sm" data-cleanup="all" data-confirm="确认执行一键清理？会删除过期分享、限流记录、临时文件和错误日志。">一键清理</button></div>
          </div>
          <div class="cleanup-card">
            <h3><i class="fa fa-file-text-o" aria-hidden="true"></i> 清空错误日志</h3>
            <p>删除 backend/logs 下的错误日志文件，不影响已有分享数据。</p>
            <div><button type="button" class="btn btn-ghost btn-sm" data-cleanup="logs" data-confirm="确认清空错误日志？">清空日志</button></div>
          </div>
        </div>
      </div>
    </div>

    <div class="panel section-gap">
      <div class="panel-head">
        <div><h2>数据备份</h2><p>导出的文件会直接下载到本地</p></div>
      </div>
      <div class="panel-body">
        <div class="btn-row">
          <a class="btn btn-primary" href="/backend/admin.php?action=export&format=json" download><i class="fa fa-download" aria-hidden="true"></i>导出全部分享 JSON</a>
          <a class="btn btn-ghost" href="/backend/admin.php?action=export&format=csv" download><i class="fa fa-file-text-o" aria-hidden="true"></i>导出分享清单 CSV</a>
        </div>
        <div class="note-box section-gap">
          JSON 备份包含完整的分享配置，可用于归档或后续恢复；CSV 适合在 Excel 里查看统计。<br>
          前台分享数据保存在 <code>backend/storage/*.json</code>，后台配置保存在 <code>backend/storage/admin.json</code> 与 <code>site-settings.json</code>。<br>
          如果忘记后台密码，可在服务器删除 <code>backend/storage/admin.json</code> 后刷新后台，会恢复初始账号 <code>admin</code> 和初始密码 <code>LoveCode@2027</code>，登录后请及时修改。
        </div>
      </div>
    </div>
  `;

  document.querySelectorAll('[data-cleanup]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.cleanup;
      if (btn.dataset.confirm && !window.confirm(btn.dataset.confirm)) return;
      btn.disabled = true;
      try {
        const result = await request('cleanup', { target });
        const parts = [];
        if (result.removedShares) parts.push(`分享 ${result.removedShares} 条`);
        if (result.removedRateFiles) parts.push(`限流文件 ${result.removedRateFiles} 个`);
        if (result.removedTmpFiles) parts.push(`临时文件 ${result.removedTmpFiles} 个`);
        if (result.clearedLogs) parts.push(`日志 ${result.clearedLogs} 个`);
        const detailText = parts.length ? `（${parts.join('，')}，释放 ${fmtBytes(result.freedBytes)}）` : '（没有需要清理的内容）';
        toast(`清理完成${detailText}`, 'success');
        await loadTools();
      } catch (error) {
        toast(error.message, 'error');
        btn.disabled = false;
      }
    });
  });
}

/* ---------- 全局事件 ---------- */
function bindGlobalEvents() {
  document.getElementById('login-form').addEventListener('submit', handleLoginSubmit);

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('logout-btn').addEventListener('click', async () => {
    try { await request('logout'); } catch {}
    state.user = null;
    state.selected.clear();
    showLoginView();
    toast('已退出登录');
  });

  document.getElementById('refresh-btn').addEventListener('click', () => loadCurrentTab());
  const mobileMenu = document.getElementById('mobile-menu-btn');
  if (mobileMenu) mobileMenu.addEventListener('click', () => document.getElementById('app-view').classList.toggle('nav-open'));
  const backdrop = document.getElementById('sidebar-backdrop');
  if (backdrop) backdrop.addEventListener('click', closeMobileNav);

  const goto = document.getElementById('banner-goto-settings');
  if (goto) goto.addEventListener('click', () => switchTab('settings'));

  const modalRoot = document.getElementById('modal-root');
  modalRoot.addEventListener('click', (event) => {
    if (event.target === modalRoot) closeModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modalRoot.classList.contains('hidden')) closeModal();
  });

  const view = document.getElementById('view');
  view.addEventListener('click', (event) => {
    const detailBtn = event.target.closest('[data-detail-id]');
    if (detailBtn) {
      openDetail(detailBtn.dataset.detailId);
      return;
    }
    const rowBtn = event.target.closest('[data-row-action]');
    if (rowBtn) {
      handleRowAction(rowBtn.dataset.rowAction, rowBtn.dataset.id);
      return;
    }
    const bulkBtn = event.target.closest('[data-bulk]');
    if (bulkBtn) {
      handleBulkAction(bulkBtn.dataset.bulk, bulkBtn.dataset.days);
      return;
    }
    const pageBtn = event.target.closest('[data-page]');
    if (pageBtn && !pageBtn.disabled) {
      const page = Number(pageBtn.dataset.page);
      if (page >= 1) {
        state.filters.page = page;
        state.selected.clear();
        loadShares(true);
      }
    }
  });
  view.addEventListener('change', (event) => {
    const target = event.target;
    if (target.id === 'shares-check-all' && state.shares) {
      if (target.checked) state.shares.items.forEach(item => state.selected.add(item.id));
      else state.shares.items.forEach(item => state.selected.delete(item.id));
      renderSharesList();
      return;
    }
    if (target.classList.contains('row-check')) {
      const id = target.dataset.id;
      if (target.checked) state.selected.add(id);
      else state.selected.delete(id);
      renderSharesList();
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  bindGlobalEvents();
  try {
    const session = await request('session');
    if (session && session.authenticated) {
      enterApp({ username: session.username, mustChangePassword: session.mustChangePassword });
    } else {
      showLoginView();
    }
  } catch (error) {
    console.warn('后台初始化失败:', error.message);
    showLoginView();
  }
});