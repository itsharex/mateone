import { guideURL } from './routes';
import {
  Scale,
  House,
  Layers,
  Users,
  Compass,
  Download,
  Monitor,
  SlidersHorizontal,
  Boxes,
  KeyRound,
  Laptop,
  Settings2,
  Wallet,
  SquareTerminal,
  Columns2,
  GitPullRequest,
  Workflow,
  Box,
  Package,
  Network,
  Database,
  LifeBuoy,
  History,
  BookOpen,
  ClipboardList,
  Brain,
  GitBranch,
  Swords,
  ShieldCheck,
  Bug,
  UserCheck,
  Sparkles,
  RotateCcw,
  Terminal,
  MousePointerClick,
  Clock,
  Rocket,
  ShieldAlert,
} from 'lucide-react';

export const languages = {
  'zh-CN': '简体中文',
  en: 'English',
  ja: '日本語',
  es: 'Español',
  ko: '한국어',
};
export const labels = {
  'zh-CN':
    '文档中心|搜索文档|入门|核心工作流|参考与排错|本页目录|上一页|下一页|外观|暗黑|浅色|跟随系统|复制|已复制|没有找到相关内容|关闭|展开导航|语言|放大截图|返回顶部|示例界面|复制失败，请手动复制|CLI 生态矩阵|源代码仓库|团队与私有化|编程攻略|角色实战|安全与合规|扩展实战与攻略',
  en: 'Docs|Search docs|Getting Started|Workflows|Reference & Troubleshooting|On this page|Previous|Next|Appearance|Dark|Light|System|Copy|Copied|No results|Close|Open navigation|Language|Enlarge image|Back to top|Example screen|Select and copy manually|Supported CLIs|Source repository|Team & Self-Hosting|Playbooks|Role Scenarios|Security & DLP|Scenarios & Playbooks',
  ja: 'ドキュメント|ドキュメントを検索|入門|コアワークフロー|リファレンスとトラブルシューティング|このページの内容|前へ|次へ|外観|ダーク|ライト|システム|コピー|コピーしました|該当する記事はありません|閉じる|メニュー|言語|画像を拡大|トップへ|画面例|手動でコピーしてください|CLI 互換マトリクス|ソースコード|チームとセルフホスト|実践ガイド|職種別シナリオ|セキュリティと DLP|シナリオと実践ガイド',
  es: 'Documentación|Buscar en la guía|Primeros pasos|Flujos de trabajo|Referencia y diagnóstico|En esta página|Anterior|Siguiente|Apariencia|Oscuro|Claro|Sistema|Copiar|Copiado|Sin resultados|Cerrar|Abrir menú|Idioma|Ampliar imagen|Volver arriba|Pantalla de ejemplo|Copia el texto manualmente|CLI compatibles|Repositorio de código|Equipo y autohospedaje|Guías prácticas|Escenarios por rol|Seguridad y DLP|Escenarios y guías',
  ko: '문서|문서 검색|시작하기|핵심 워크플로우|레퍼런스 및 문제 해결|이 페이지에서|이전|다음|화면 설정|다크|라이트|시스템|복사|복사됨|검색 결과 없음|닫기|메뉴 열기|언어|이미지 확대|맨 위로|화면 예시|직접 복사하세요|지원 CLI 매트릭스|소스 저장소|팀 및 자체 호스팅|실전 공략|직군별 시나리오|보안 및 DLP|시나리오 및 실전 공략',
};
const productMenus = { en: 'Why MateOne', ja: 'MateOne を選ぶ理由', es: 'Por qué MateOne', ko: 'MateOne이 필요한 이유' };
const homeMenus = { en: 'Home', ja: 'ホーム', es: 'Inicio', ko: '홈' };
export const ROUTE_REDIRECTS = {
  compare: 'product',
  intro: 'quickstart',
  install: 'quickstart',
  desktop: 'quickstart',
  settings: 'config-schema',
  models: 'quickstart',
  provider: 'cli-setup-guides',
  local: 'supported-clis',
  manage: 'cli-management',
  accounts: 'cli-management',
  chat: 'cli-management',
  review: 'diff-review',
  'git-studio': 'diff-review',
  orca: 'automation-and-goals',
  workflow: 'automation-and-goals',
  agents: 'automation-and-goals',
  'artifacts-and-devices': 'automation-and-goals',
  database: 'workbench-tools',
  'dev-workbench': 'workbench-tools',
  storage: 'data-privacy',
  architecture: 'architecture-dev',
  packaging: 'architecture-dev',
  help: 'troubleshooting',
};

const topics = [
  ['home', House, 'start', '首页'],
  ['product', Layers, 'start', '简介：为什么需要 MateOne'],
  ['quickstart', Rocket, 'start', '3 分钟快速开始'],
  ['concepts', Compass, 'start', '核心概念'],
  ['cli-management', SquareTerminal, 'workspace', '统一纳管多款 CLI'],
  ['arena', Columns2, 'workspace', 'Arena 多模型对比'],
  ['diff-review', GitPullRequest, 'workspace', 'Diff 审查与代码落盘'],
  ['workbench-tools', SlidersHorizontal, 'workspace', '一体化研发工作台'],
  ['automation-and-goals', Workflow, 'workspace', '自动化、目标与产物'],
  ['dlp', ShieldAlert, 'security', '本地 DLP 脱敏机制'],
  ['data-privacy', ShieldCheck, 'security', '数据边界与隐私承诺'],
  ['supported-clis', Laptop, 'models', '30 款 CLI 兼容总表'],
  ['cli-setup-guides', KeyRound, 'models', '主流 CLI 与模型接入'],
  ['deployment-modes', Scale, 'engineering', '单机与私有团队模式对比'],
  ['self-hosting', Network, 'engineering', '私有化部署与权限审计'],
  ['config-schema', Settings2, 'support', '配置文件 Schema 参考'],
  ['shortcuts', Terminal, 'support', '快捷键与斜杠命令'],
  ['troubleshooting', LifeBuoy, 'support', '常见报错与排查'],
  ['architecture-dev', Package, 'support', '技术架构与桌面端构建'],
  ['changelog', History, 'support', '版本更新日志'],
  ['blender-mcp', Box, 'workspace', 'Blender 3D 建模与 MCP'],
  ['dev-all-in-one-workspace', Laptop, 'scenarios', '开发者免装六大桌面工具'],
  ['dev-zero-ssh-client-ops', Terminal, 'scenarios', '免装 SSH 客户端远程运维'],
  ['dev-zero-db-client-sql', Database, 'scenarios', '免装数据库客户端：查询与审计'],
  ['dev-zero-api-client-toolkit', SlidersHorizontal, 'scenarios', '免装 API 调试与离线工具箱'],
  ['dev-ide-free-git-review', GitPullRequest, 'scenarios', '免开重型 IDE 审查代码'],
  ['pm-canvas-prototype-no-design-tool', Layers, 'scenarios', '产品免装画图软件出原型'],
  ['pm-from-prd-to-working-mvp', Sparkles, 'scenarios', '产品经理从 PRD 开发 MVP'],
  ['pm-visual-slides-and-3d-showcase', Box, 'scenarios', '汇报 PPT 与 3D 交互展示'],
  ['qa-script-and-api-regression', Bug, 'scenarios', '测试自动化脚本与接口回归'],
  ['qa-ssh-logs-and-bug-triage', ShieldCheck, 'scenarios', '测试连接 SSH 查看日志排障'],
  ['qa-har-diff-and-prd-acceptance', ClipboardList, 'scenarios', 'HAR 抓包对比与 PRD 验收'],
  ['team-incident-warroom-closed-loop', Clock, 'scenarios', '线上故障 15 分钟协同排查'],
  ['solo-engineer-remote-workstation', Monitor, 'scenarios', '多设备远程访问与自治任务'],
  ['prompt-engineering', BookOpen, 'playbooks', '四段式提示词编写指南'],
  ['plan-before-code', ClipboardList, 'playbooks', '先规划再编码的执行方法'],
  ['context-and-memory', Brain, 'playbooks', '上下文管理与项目记忆'],
  ['parallel-worktrees', GitBranch, 'playbooks', '并行 Git Worktree 协作'],
  ['arena-design-review', Swords, 'playbooks', 'Arena 盲测技术方案评审'],
  ['adversarial-review', ShieldCheck, 'playbooks', '对抗式代码审查流程'],
  ['tdd-bug-hunting', Bug, 'playbooks', '基于证据的排障与测试'],
  ['multi-agent-handoff', UserCheck, 'playbooks', '多智能体分工与交接'],
  ['skill-compounding', Sparkles, 'playbooks', '复用团队 SKILL.md 技能'],
  ['legacy-refactoring', RotateCcw, 'playbooks', '存量代码安全重构策略'],
  ['ssh-adversarial-ops', Terminal, 'playbooks', 'SSH 运维命令安全审查'],
  ['browser-computer-automation', MousePointerClick, 'playbooks', '浏览器与桌面自动化操作'],
  ['scheduled-engineering-audits', Clock, 'playbooks', '定时工程巡检工作流'],
];
// Validate old share links without downloading the entire language bundle.
export function topicId(id) {
  const resolved = ROUTE_REDIRECTS[id] ?? id;
  return topics.some(([key]) => key === resolved) ? resolved : 'home';
}

// The static homepage only needs navigation labels and its own content.
export function homeGuide(pages) {
  return pages.map(({ id, title, menu, lead, sections, copy, script }) =>
    id === 'home' ? { id, title, menu, lead, sections, copy, script } : { id, title, menu },
  );
}

export function restoreHome(entries) {
  return entries.map((entry) => {
    const [, Icon, folder] = topics.find(([id]) => id === entry.id);
    return { ...entry, Icon, group: groups[folder] };
  });
}

const groups = {
  start: 2,
  workspace: 3,
  security: 27,
  models: 22,
  engineering: 24,
  support: 4,
  scenarios: 26,
  playbooks: 25,
};
export const sectionOrder = [2, 3, 27, 22, 24, 4, 26, 25];
// A single dynamic entry per language avoids one loader request per article.
const bundles = import.meta.glob('./guides/guide-*.js', { import: 'default' });

function parsePage(files, lang, [id, Icon, folder, label]) {
  const path = folder + '/' + id + '.md';
  const source = files['../../content/' + lang + '/' + path];
  if (!source?.startsWith('# ')) throw Error('Missing article or title: ' + lang + '/' + path);
  const [header, ...blocks] = source.trim().split(/^## /m);
  const [title, ...lead] = header.slice(2).trim().split('\n');
  const sections = blocks.map((block) => {
    const [heading, ...lines] = block.trim().split('\n');
    return { heading, body: lines.join('\n').trim() };
  });
  return {
    id,
    Icon,
    path,
    group: groups[folder],
    title,
    menu:
      lang === 'zh-CN'
        ? label
        : id === 'home'
          ? homeMenus[lang]
          : id === 'product'
            ? productMenus[lang]
            : title,
    lead: lead.join('\n').trim(),
    sections,
  };
}

function slug(heading) {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
    .replaceAll(' ', '-');
}

// Relative Markdown links also work when browsing the repository directly.
async function buildGuide(lang) {
  const files = await bundles['./guides/guide-' + lang + '.js']();
  const pages = topics.map((topic) => parsePage(files, lang, topic));
  for (const page of pages) {
    const base = new URL(page.path, 'https://docs.invalid/');
    function resolve(markdown) {
      return markdown
        .replaceAll('../../../public/', './')
        .replace(/\]\(((?!https?:\/\/)[^)\s]+\.md(?:#[^)]+)?|#[^)]+)\)/g, (_, href) => {
          const url = new URL(href, base);
          const target = pages.find((p) => '/' + p.path === url.pathname);
          if (!target) throw Error('Broken article link in ' + page.path + ': ' + href);
          const route = guideURL(lang, target.id);
          if (!url.hash) return '](' + route + ')';
          const key = decodeURIComponent(url.hash.slice(1));
          const i = target.sections.findIndex((s) => slug(s.heading) === key);
          if (i < 0) throw Error('Unknown heading in ' + target.path + ': ' + key);
          return '](' + guideURL(lang, target.id, i) + ')';
        });
    }
    page.lead = resolve(page.lead);
    page.sections.forEach((section) => (section.body = resolve(section.body)));
  }
  return pages;
}
const guides = new Map();
export function loadGuide(lang) {
  if (!guides.has(lang)) {
    guides.set(
      lang,
      buildGuide(lang).catch((error) => {
        guides.delete(lang);
        throw error;
      }),
    );
  }
  return guides.get(lang);
}
