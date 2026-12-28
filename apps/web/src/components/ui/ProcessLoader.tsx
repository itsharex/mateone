import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Check,
  Cpu,
  FileCode2,
  FolderGit2,
  GitBranch,
  GitCompareArrows,
  GitPullRequest,
  Globe,
  Layers,
  Server,
  Sparkles,
} from 'lucide-react';

export interface UiBrandMarkProps {
  size?: number;
  animated?: boolean;
  className?: string;
}

/**
 * Reusable MateOne rounded-squircle emblem with optional animated progress contour.
 * Adapts automatically across Light, Dark, and Eye-Care themes via semantic CSS tokens.
 */
export function UiBrandMark({ size = 36, animated = true, className = '' }: UiBrandMarkProps) {
  return (
    <span
      className={`mo-mark-wrap relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: `${size}px`, height: `${size}px` }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        className={`${animated ? 'mo-mark-breathe' : ''} block overflow-visible`}
      >
        <rect
          x="1.5"
          y="1.5"
          width="61"
          height="61"
          rx="17"
          fill="var(--mo-bg-surface)"
          stroke="var(--mo-border-default)"
          strokeWidth="2"
        />
        {animated && (
          <rect
            x="1.5"
            y="1.5"
            width="61"
            height="61"
            rx="17"
            fill="none"
            stroke="var(--mo-fg-primary)"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeDasharray="62 180"
            className="mo-orbit-arc"
          />
        )}
        <path
          fill="var(--mo-fg-primary)"
          transform="translate(6 0) skewX(-10)"
          d="M10 50V29a13 13 0 0 1 22-9.38A13 13 0 0 1 54 29v16l-9 5V29a4.25 4.25 0 0 0-8.5 0v16l-9 5V29a4.25 4.25 0 0 0-8.5 0v16l-9 5Z"
        />
      </svg>
    </span>
  );
}

export type UiProcessLoaderScene =
  | 'default'
  | 'repo'
  | 'code'
  | 'diff'
  | 'pr'
  | 'agent'
  | 'network';

export type UiProcessLoaderVariant = 'panel' | 'inline' | 'overlay';

export interface UiProcessLoaderProps {
  title?: string;
  subtitle?: string;
  steps?: string[];
  activeStep?: number;
  stepIntervalMs?: number;
  progress?: number;
  scene?: UiProcessLoaderScene;
  variant?: UiProcessLoaderVariant;
  compactCard?: boolean;
  sourceIcon?: ReactNode;
  targetIcon?: ReactNode;
  className?: string;
}

function renderSceneIcons(scene: UiProcessLoaderScene): { source: ReactNode; target: ReactNode } {
  switch (scene) {
    case 'repo':
      return {
        source: <FolderGit2 className="h-4 w-4" />,
        target: <GitBranch className="h-4 w-4" />,
      };
    case 'code':
      return {
        source: <FileCode2 className="h-4 w-4" />,
        target: <Sparkles className="h-4 w-4" />,
      };
    case 'diff':
      return {
        source: <GitCompareArrows className="h-4 w-4" />,
        target: <Sparkles className="h-4 w-4" />,
      };
    case 'pr':
      return {
        source: <GitPullRequest className="h-4 w-4" />,
        target: <Globe className="h-4 w-4" />,
      };
    case 'agent':
      return {
        source: <Cpu className="h-4 w-4" />,
        target: <Sparkles className="h-4 w-4" />,
      };
    case 'network':
      return {
        source: <Server className="h-4 w-4" />,
        target: <Activity className="h-4 w-4" />,
      };
    default:
      return {
        source: <Layers className="h-4 w-4" />,
        target: <Sparkles className="h-4 w-4" />,
      };
  }
}

/**
 * Unified framework process loading component for MateOne.
 * Supports `inline`, `panel`, and `overlay` layouts, scene-aware pipeline icons,
 * determinate (`progress`) or indeterminate shimmer bars, and controlled or auto-cycling steps.
 */
export function UiProcessLoader({
  title,
  subtitle,
  steps,
  activeStep,
  stepIntervalMs = 900,
  progress,
  scene = 'default',
  variant = 'panel',
  compactCard = false,
  sourceIcon,
  targetIcon,
  className = '',
}: UiProcessLoaderProps) {
  const safeSteps = steps && steps.length > 0 ? steps : [];
  const isControlledStep = typeof activeStep === 'number';
  const [autoStepIdx, setAutoStepIdx] = useState(0);

  useEffect(() => {
    if (isControlledStep || safeSteps.length <= 1) return;
    setAutoStepIdx(0);
    const timer = window.setInterval(() => {
      setAutoStepIdx((prev) => (prev + 1) % safeSteps.length);
    }, Math.max(250, stepIntervalMs));
    return () => window.clearInterval(timer);
  }, [isControlledStep, safeSteps.length, stepIntervalMs]);

  const currentStep = isControlledStep
    ? Math.max(0, Math.min(safeSteps.length, Math.floor(activeStep)))
    : autoStepIdx;

  if (variant === 'inline') {
    return (
      <div
        data-testid="mateone-process-loader"
        className={`inline-flex items-center gap-2 text-[11.5px] ${className}`}
        style={{ color: 'var(--mo-fg-muted)' }}
      >
        <UiBrandMark size={18} />
        {title && <span className="truncate font-medium">{title}</span>}
        <span className="inline-flex items-center gap-0.5" aria-hidden="true">
          <span className="mo-typing-dot h-1 w-1 rounded-full" style={{ backgroundColor: 'var(--mo-fg-muted)' }} />
          <span
            className="mo-typing-dot h-1 w-1 rounded-full"
            style={{ backgroundColor: 'var(--mo-fg-muted)', animationDelay: '140ms' }}
          />
          <span
            className="mo-typing-dot h-1 w-1 rounded-full"
            style={{ backgroundColor: 'var(--mo-fg-muted)', animationDelay: '280ms' }}
          />
        </span>
      </div>
    );
  }

  const icons = renderSceneIcons(scene);
  const leftIcon = sourceIcon ?? icons.source;
  const rightIcon = targetIcon ?? icons.target;
  const markSize = compactCard ? 36 : 44;
  const hasProgress = typeof progress === 'number' && Number.isFinite(progress);
  const clampedProgress = hasProgress ? Math.max(0, Math.min(100, progress)) : 0;

  const card = (
    <div
      className={`flex w-full flex-col items-center rounded-2xl border ${
        compactCard ? 'max-w-[290px] gap-3 px-4 py-4' : 'max-w-[360px] gap-4 px-6 py-6'
      }`}
      style={{
        backgroundColor: 'var(--mo-bg-surface)',
        borderColor: 'var(--mo-border-default)',
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.06)',
      }}
    >
      {/* Animated 3-node process pipeline */}
      <div className="flex w-full items-center justify-center gap-0">
        {!compactCard && (
          <>
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: 'var(--mo-bg-canvas)',
                borderColor: 'var(--mo-border-default)',
                color: 'var(--mo-fg-secondary)',
              }}
              aria-hidden="true"
            >
              {leftIcon}
            </div>
            <svg viewBox="0 0 56 16" className="h-4 w-12 shrink-0 overflow-visible" aria-hidden="true">
              <line
                x1="0"
                y1="8"
                x2="56"
                y2="8"
                stroke="var(--mo-fg-muted)"
                strokeOpacity="0.45"
                strokeWidth="1.6"
                strokeDasharray="3 5"
                className="mo-wire-flow"
              />
              <circle r="2.6" fill="var(--mo-fg-primary)" cy="8">
                <animate attributeName="cx" values="2;54" dur="1.35s" repeatCount="indefinite" />
                <animate
                  attributeName="opacity"
                  values="0;1;1;0"
                  keyTimes="0;0.15;0.85;1"
                  dur="1.35s"
                  repeatCount="indefinite"
                />
              </circle>
            </svg>
          </>
        )}

        <div
          className="mo-hub-halo flex items-center justify-center rounded-[20px] p-1"
          style={{ backgroundColor: 'var(--mo-bg-canvas)' }}
        >
          <UiBrandMark size={markSize} />
        </div>

        {!compactCard && (
          <>
            <svg viewBox="0 0 56 16" className="h-4 w-12 shrink-0 overflow-visible" aria-hidden="true">
              <line
                x1="0"
                y1="8"
                x2="56"
                y2="8"
                stroke="var(--mo-fg-muted)"
                strokeOpacity="0.45"
                strokeWidth="1.6"
                strokeDasharray="3 5"
                className="mo-wire-flow"
              />
              <circle r="2.6" fill="var(--mo-bg-canvas)" stroke="var(--mo-fg-primary)" strokeWidth="1.6" cy="8">
                <animate
                  attributeName="cx"
                  values="2;54"
                  dur="1.35s"
                  begin="0.45s"
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="opacity"
                  values="0;1;1;0"
                  keyTimes="0;0.15;0.85;1"
                  dur="1.35s"
                  begin="0.45s"
                  repeatCount="indefinite"
                />
              </circle>
            </svg>
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: 'var(--mo-bg-canvas)',
                borderColor: 'var(--mo-border-default)',
                color: 'var(--mo-fg-primary)',
              }}
              aria-hidden="true"
            >
              {rightIcon}
            </div>
          </>
        )}
      </div>

      {/* Title & subtitle */}
      {(title || subtitle) && (
        <div className="space-y-0.5 text-center">
          {title && (
            <div
              className="text-xs font-semibold tracking-tight"
              style={{ color: 'var(--mo-fg-primary)' }}
            >
              {title}
            </div>
          )}
          {subtitle && (
            <div className="max-w-[260px] truncate text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {subtitle}
            </div>
          )}
        </div>
      )}

      {/* Determinate or indeterminate shimmer track */}
      <div
        className="relative h-[3px] w-full overflow-hidden rounded-full"
        style={{ backgroundColor: 'var(--mo-bg-elevated)' }}
        role={hasProgress ? 'progressbar' : undefined}
        aria-valuenow={hasProgress ? Math.round(clampedProgress) : undefined}
        aria-valuemin={hasProgress ? 0 : undefined}
        aria-valuemax={hasProgress ? 100 : undefined}
      >
        {hasProgress ? (
          <span
            className="block h-full rounded-full transition-[width] duration-200"
            style={{ width: `${clampedProgress}%`, backgroundColor: 'var(--mo-fg-primary)' }}
          />
        ) : (
          <span
            className="mo-shimmer-bar absolute inset-y-0 left-0 w-2/5 rounded-full"
            style={{ backgroundColor: 'var(--mo-fg-primary)', opacity: 0.78 }}
          />
        )}
      </div>

      {/* Staged process checklist */}
      {safeSteps.length > 0 && (
        <ul className="w-full space-y-1.5 text-[11px]">
          {safeSteps.map((step, idx) => {
            const isDone = idx < currentStep;
            const isActive = idx === currentStep;
            return (
              <li
                key={`${idx}-${step}`}
                className="mo-step-in flex items-center gap-2 transition-opacity"
                style={{
                  color: isActive
                    ? 'var(--mo-fg-primary)'
                    : isDone
                      ? 'var(--mo-fg-secondary)'
                      : 'var(--mo-fg-muted)',
                  opacity: isActive ? 1 : isDone ? 0.85 : 0.55,
                  fontWeight: isActive ? 500 : 400,
                }}
              >
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {isDone ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : isActive ? (
                    <span
                      className="mo-live-ring h-2 w-2 rounded-full"
                      style={{ backgroundColor: 'var(--mo-fg-primary)' }}
                    />
                  ) : (
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--mo-border-default)' }}
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">{step}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  if (variant === 'overlay') {
    return (
      <div
        data-testid="mateone-process-loader"
        className={`absolute inset-0 z-20 flex items-center justify-center bg-black/15 p-4 backdrop-blur-[2px] ${className}`}
      >
        {card}
      </div>
    );
  }

  return (
    <div
      data-testid="mateone-process-loader"
      className={`flex h-full min-h-[140px] w-full flex-col items-center justify-center p-4 ${className}`}
    >
      {card}
    </div>
  );
}
