import React, { createContext, useCallback, useContext, useMemo } from 'react';
import {
  Link,
  useNavigate,
  type LinkProps,
  type NavigateOptions,
  type To,
} from 'react-router-dom';
import {
  detectPortalEmbedded,
  normalizeBasePath,
  resolveEffectiveEmbedded,
  resolveHostPath,
  resolveModulePath,
} from '../utils/routing';

export type ModuleNavigateScope = 'module' | 'host';

export interface ModuleRoutingContextValue {
  basePath: string;
  isEmbedded: boolean;
}

const ModuleRoutingContext = createContext<ModuleRoutingContextValue | null>(null);

export interface ModuleRoutingProviderProps {
  /** 子模块挂载前缀，如 "/pipeline"、"/contract" */
  basePath: string;
  /** 是否以嵌入模式运行（内部自动兜底探测 window.__POWERED_BY_PORTAL__） */
  isEmbedded?: boolean;
  children: React.ReactNode;
}

/**
 * 微前端模块路由上下文 Provider：
 * 在子应用根部挂载一次即可，内部页面无需逐层透传 isEmbedded 与 basePath。
 */
export const ModuleRoutingProvider: React.FC<ModuleRoutingProviderProps> = ({
  basePath,
  isEmbedded,
  children,
}) => {
  const normalizedBasePath = normalizeBasePath(basePath);
  const effectiveEmbedded = resolveEffectiveEmbedded(isEmbedded);

  const value = useMemo<ModuleRoutingContextValue>(
    () => ({
      basePath: normalizedBasePath,
      isEmbedded: effectiveEmbedded,
    }),
    [normalizedBasePath, effectiveEmbedded],
  );

  return (
    <ModuleRoutingContext.Provider value={value}>
      {children}
    </ModuleRoutingContext.Provider>
  );
};

export interface UseModuleRoutingResult {
  /** 规范化后的模块基础路径（如 "/pipeline"） */
  basePath: string;
  /** 当前是否处于 CodeBench 嵌入模式 */
  isEmbedded: boolean;
  /** 将模块内路径解析为适配当前运行模式的可跳转路径 */
  resolvePath: (path: string) => string;
  /** 解析宿主路径（不拼接模块前缀） */
  resolveHostPath: (path: string) => string;
  /** 模块内跳转（默认自动按运行模式补齐 /<module_key> 前缀） */
  navigateModule: (to: string, options?: NavigateOptions) => void;
  /** 跳往 CodeBench 宿主路由（显式不加模块前缀，如 /admin/teams/repositories） */
  navigateHost: (to: string, options?: NavigateOptions) => void;
  /** 历史栈相对步进（如前进 1 / 后退 -1） */
  navigateDelta: (delta: number) => void;
}

function resolveRouterTo(
  to: To,
  scope: ModuleNavigateScope,
  basePath: string,
  isEmbedded: boolean,
): To {
  const resolver =
    scope === 'host'
      ? resolveHostPath
      : (p: string) => resolveModulePath(p, basePath, isEmbedded);

  if (typeof to === 'string') {
    return resolver(to);
  }

  return {
    ...to,
    pathname: to.pathname !== undefined ? resolver(to.pathname) : to.pathname,
  };
}

/**
 * 统一的微前端导航 Hook：
 * - 默认优先读取 ModuleRoutingProvider 下发的 basePath 与 isEmbedded；
 * - 未包裹 Provider 时也可传入 overrideBasePath 降级使用。
 */
export function useModuleRouting(
  overrideBasePath?: string,
  overrideEmbedded?: boolean,
): UseModuleRoutingResult {
  const ctx = useContext(ModuleRoutingContext);
  const rawNavigate = useNavigate();

  const basePath =
    overrideBasePath !== undefined
      ? normalizeBasePath(overrideBasePath)
      : (ctx?.basePath ?? '');
  const isEmbedded =
    overrideEmbedded !== undefined
      ? overrideEmbedded
      : (ctx?.isEmbedded ?? detectPortalEmbedded());

  const resolvePath = useCallback(
    (path: string) => resolveModulePath(path, basePath, isEmbedded),
    [basePath, isEmbedded],
  );

  const navigateModule = useCallback(
    (to: string, options?: NavigateOptions) => {
      rawNavigate(resolveModulePath(to, basePath, isEmbedded), options);
    },
    [rawNavigate, basePath, isEmbedded],
  );

  const navigateHost = useCallback(
    (to: string, options?: NavigateOptions) => {
      rawNavigate(resolveHostPath(to), options);
    },
    [rawNavigate],
  );

  const navigateDelta = useCallback(
    (delta: number) => {
      rawNavigate(delta);
    },
    [rawNavigate],
  );

  return useMemo(
    () => ({
      basePath,
      isEmbedded,
      resolvePath,
      resolveHostPath,
      navigateModule,
      navigateHost,
      navigateDelta,
    }),
    [basePath, isEmbedded, resolvePath, navigateModule, navigateHost, navigateDelta],
  );
}

export interface ModuleLinkProps extends Omit<LinkProps, 'to'> {
  to: To;
  /** 跳转作用域：默认 'module' 自动处理模块前缀；'host' 指向宿主路由不加前缀 */
  scope?: ModuleNavigateScope;
  /** 可选覆盖模块前缀 */
  basePath?: string;
}

/**
 * 适配微前端双模运行的语义化 Link 组件：
 * 渲染标准 <a> 标签，同时兼容左键 SPA 跳转与右键/中键新标签页打开。
 */
export const ModuleLink = React.forwardRef<HTMLAnchorElement, ModuleLinkProps>(
  ({ to, scope = 'module', basePath: overrideBasePath, ...rest }, ref) => {
    const ctx = useContext(ModuleRoutingContext);
    const effectiveBasePath =
      overrideBasePath !== undefined
        ? normalizeBasePath(overrideBasePath)
        : (ctx?.basePath ?? '');
    const effectiveEmbedded = ctx?.isEmbedded ?? detectPortalEmbedded();

    const resolvedTo = resolveRouterTo(
      to,
      scope,
      effectiveBasePath,
      effectiveEmbedded,
    );

    return <Link ref={ref} to={resolvedTo} {...rest} />;
  },
);

ModuleLink.displayName = 'ModuleLink';

export interface BoundModuleProviderProps {
  isEmbedded?: boolean;
  children: React.ReactNode;
}

export interface BoundModuleLinkProps extends Omit<ModuleLinkProps, 'basePath'> {}

export interface ModuleRoutingKit {
  basePath: string;
  Provider: React.FC<BoundModuleProviderProps>;
  resolvePath: (path: string, isEmbedded?: boolean) => string;
  resolveHostPath: (path: string) => string;
  useRouting: () => UseModuleRoutingResult;
  useNavigate: () => UseModuleRoutingResult;
  Link: React.ForwardRefExoticComponent<
    BoundModuleLinkProps & React.RefAttributes<HTMLAnchorElement>
  >;
}

/**
 * 工厂函数：为指定子模块创建绑定了固定 basePath 的完整路由工具集。
 *
 * 示例：
 *   const routing = createModuleRouting('/pipeline');
 *   export const PipelineRoutingProvider = routing.Provider;
 *   export const usePipelineNavigate = routing.useNavigate;
 *   export const PipelineLink = routing.Link;
 */
export function createModuleRouting(moduleBasePath: string): ModuleRoutingKit {
  const normalizedBase = normalizeBasePath(moduleBasePath);

  const Provider: React.FC<BoundModuleProviderProps> = ({ isEmbedded, children }) => (
    <ModuleRoutingProvider basePath={normalizedBase} isEmbedded={isEmbedded}>
      {children}
    </ModuleRoutingProvider>
  );
  Provider.displayName = `ModuleRoutingProvider(${normalizedBase || '/'})`;

  const resolvePath = (path: string, isEmbedded?: boolean): string =>
    resolveModulePath(path, normalizedBase, isEmbedded);

  const useRouting = (): UseModuleRoutingResult => useModuleRouting(normalizedBase);

  const BoundLink = React.forwardRef<HTMLAnchorElement, BoundModuleLinkProps>(
    (props, ref) => <ModuleLink ref={ref} {...props} basePath={normalizedBase} />,
  );
  BoundLink.displayName = `ModuleLink(${normalizedBase || '/'})`;

  return {
    basePath: normalizedBase,
    Provider,
    resolvePath,
    resolveHostPath,
    useRouting,
    useNavigate: useRouting,
    Link: BoundLink,
  };
}
