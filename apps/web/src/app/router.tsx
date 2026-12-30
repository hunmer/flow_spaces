/**
 * Vite/SPA 路由表（复刻 Next.js App Router 中被排除的 7 个 page.tsx 壳）。
 *
 * Next 壳 → SPA 路由的对应关系（见 MIGRATION-NOTES.md）：
 *   app/page.tsx                    → "/" 重定向到 /home
 *   app/workflows/page.tsx          → <WorkflowsPage />
 *   app/workflows/share/page.tsx    → 该文件是完整业务页（非壳），已原样复制到 app/workflows/share/page.tsx
 *   app/workflows/[id]/page.tsx     → <WorkflowEditorPageClient />
 *   app/mini-apps/page.tsx          → <MiniAppPage />
 *   app/mini-apps/[id]/page.tsx     → <MiniAppEditorPageClient />
 *   app/mini-apps-preview/page.tsx  → <MiniAppPreviewPageClient />（query: ?id=xxx）
 *   app/mini-apps-preview/[id]/page.tsx → 同上（path 参数版本）
 *   app/login/page.tsx              → 账号登录与注册
 */
import { sdk } from "@/lib/sdk";
import { isMiniAppPreviewPath, loginHrefWithRef } from "@/lib/routes";
import { PreviewLoading } from "@/components/mini-apps/preview-loading";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useMatch, useParams, useSearchParams } from "react-router-dom";
import { NotFoundPage, MiniAppPreviewEmptyState } from "@/app/placeholders";
import { SidebarRail } from "@/components/sidebar-rail/SidebarRail";
import { MarketingHome } from "@/components/home/marketing-home";

const WorkflowsPage = lazy(() => import("@/components/workflows/workflows-page").then(m => ({ default: m.WorkflowsPage })));
const WorkflowPluginsPage = lazy(() => import("@/components/workflow/workflow-plugins-page").then(m => ({ default: m.WorkflowPluginsPage })));
const MiniAppPage = lazy(() => import("@/components/mini-apps/mini-apps-page").then(m => ({ default: m.MiniAppPage })));
const WorkflowEditorPageClient = lazy(() => import("@/app/workflows/[id]/workflow-editor-page-client"));
const MiniAppEditorPageClient = lazy(() => import("@/app/mini-apps/[id]/mini-app-editor-page-client"));
const MiniAppPreviewPageClient = lazy(() => import("@/app/mini-apps-preview/[id]/preview-page-client"));
const WorkflowSharePage = lazy(() => import("@/app/workflows/share/page"));
const AccountPage = lazy(() => import('./account-page'));
const PublicShare = lazy(() => import('./public-share'));

function ShareRoute() {
  const { key = '' } = useParams();
  return <PublicShare key={key} shareKey={key} />;
}

function RouteFallback() {
  const { pathname } = useLocation();
  return isMiniAppPreviewPath(pathname) ? <PreviewLoading /> : <Skeleton className="size-full" />;
}

function WorkspaceGuard() {
  const [user, setUser] = useState<Awaited<ReturnType<typeof sdk.auth.me>> | null>();
  const miniApps = useMatch('/mini-apps');
  const [params] = useSearchParams();
  useEffect(() => {
    let active = true;
    sdk.auth.me().then(user => { if (active) setUser(user); })
      .catch(() => { if (active) setUser(null); });
    return () => { active = false; };
  }, []);
  if (user === undefined) return <RouteFallback />;
  if (!user || user.role === 'guest') return <Navigate to={loginHrefWithRef()} replace />;
  if (miniApps && (user.role !== 'root' || params.get('view') === 'account')) {
    return <AccountPage initialUser={user}><MiniAppPage readOnly /></AccountPage>;
  }
  return user.role === 'root' ? <Outlet /> : <Navigate to="/account" replace />;
}

const LoginPage = lazy(() => import("@/app/login/page"));

/**
 * /mini-apps-preview 的空态兜底：query (?id=) 与 path (:id) 都没有项目 id 时，
 * 业务组件会以空串调用 sdk.miniApp.get('') 并渲染原始 404 报错文案。
 * 这里在进入业务组件前拦截，渲染友好空态（适配层增强，业务文件零改动）。
 */
function MiniAppPreviewRoute() {
  const [searchParams] = useSearchParams();
  const params = useParams();
  const projectId = searchParams.get("id") || params.id || "";
  if (!projectId) return <MiniAppPreviewEmptyState />;
  return <MiniAppPreviewPageClient />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* 默认落地 /home（uiarc metrics-dashboard 占位首页） */}
        <Route path="/" element={<Navigate to="/home" replace />} />
        {/* 全局侧边栏布局：首页/列表页与 404 进侧边栏壳；
            编辑器/share/preview/login 为全屏页，不套侧边栏 */}
        <Route path="/account" element={<AccountPage />} />
        <Route path="/share/:key" element={<ShareRoute />} />
        <Route element={<WorkspaceGuard />}>
          <Route element={<SidebarRail />}>
            <Route path="/home" element={<MarketingHome />} />
            <Route path="/workflows" element={<WorkflowsPage />} />
            <Route path="/plugins" element={<WorkflowPluginsPage />} />
            <Route path="/mini-apps" element={<MiniAppPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="/workflows/share" element={<WorkflowSharePage />} />
          <Route path="/workflows/:id" element={<WorkflowEditorPageClient />} />
          <Route path="/mini-apps/:id" element={<MiniAppEditorPageClient />} />
          <Route path="/mini-apps-preview" element={<MiniAppPreviewRoute />} />
          <Route path="/mini-apps-preview/:id" element={<MiniAppPreviewRoute />} />
        </Route>
        <Route path="/login" element={<LoginPage />} />
      </Routes>
    </Suspense>
  );
}
