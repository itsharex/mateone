import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { UiButton, UiModal, UiSelect, type UiSelectOption } from '../../components/ui';
import { useI18n } from '../../i18n';
import { DEFAULT_GOAL_LIMITS, type GoalLimits, type SessionGoalRecord } from './goalApi';

const UNLIMITED = '__unlimited__';
const MAX_TURNS_PRESETS = [10, 20, 50, 100];
const BUDGET_PRESETS = [500_000, 1_000_000, 2_000_000, 5_000_000];
const NO_PROGRESS_PRESETS = [2, 3, 5];

function formatTokenPreset(n: number): string {
  if (n % 1_000_000 === 0) return `${n / 1_000_000}M`;
  if (n % 1000 === 0) return `${n / 1000}K`;
  return String(n);
}

function buildLimitOptions(
  current: number | null,
  presets: number[],
  formatter: (n: number) => string,
  noLimitLabel: string,
): UiSelectOption[] {
  const nums = current != null && !presets.includes(current) ? [current, ...presets] : presets;
  return [
    ...nums.map((n) => ({ value: String(n), label: formatter(n) })),
    { value: UNLIMITED, label: noLimitLabel },
  ];
}

export interface GoalDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialObjective?: string;
  editingGoal?: SessionGoalRecord | null;
  onClose: () => void;
  onSubmit: (objective: string, limits: GoalLimits) => Promise<void>;
}

export function GoalDialog({
  open,
  mode,
  initialObjective = '',
  editingGoal,
  onClose,
  onSubmit,
}: GoalDialogProps) {
  const { t } = useI18n();
  const [objective, setObjective] = useState('');
  const [limits, setLimits] = useState<GoalLimits>(DEFAULT_GOAL_LIMITS);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) {
      setSaving(false);
      setError(null);
      return;
    }
    if (mode === 'edit' && editingGoal) {
      setObjective(editingGoal.objective);
      setLimits({
        maxTurns: editingGoal.maxTurns,
        budgetTokens: editingGoal.budgetTokens,
        noProgressLimit: editingGoal.noProgressLimit,
      });
      setAdvancedOpen(
        editingGoal.status === 'budgetLimited' ||
          editingGoal.maxTurns != null ||
          editingGoal.budgetTokens != null ||
          editingGoal.noProgressLimit !== DEFAULT_GOAL_LIMITS.noProgressLimit,
      );
    } else {
      setObjective(initialObjective);
      setLimits(DEFAULT_GOAL_LIMITS);
      setAdvancedOpen(false);
    }
    setError(null);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open, mode, initialObjective, editingGoal]);

  const trimmed = objective.trim();
  const noLimitLabel = t('goal.limits.noLimit');

  const handleSave = async () => {
    if (saving) return;
    if (!trimmed) {
      setError(t('goal.dialog.emptyError'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed, limits);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('goal.dialog.failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <UiModal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={mode === 'edit' ? t('goal.dialog.editTitle') : t('goal.dialog.createTitle')}
      subtitle={t('goal.dialog.description')}
      size="md"
      footer={
        <>
          <UiButton variant="ghost" size="sm" disabled={saving} onClick={onClose}>
            {t('goal.dialog.cancel')}
          </UiButton>
          <UiButton
            data-testid="goal-dialog-submit-btn"
            variant="primary"
            size="sm"
            disabled={saving || !trimmed}
            onClick={() => void handleSave()}
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{mode === 'edit' ? t('goal.dialog.save') : t('goal.dialog.start')}</span>
          </UiButton>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="session-goal-objective"
            className="block text-xs font-medium"
            style={{ color: 'var(--mo-fg-primary)' }}
          >
            {t('goal.dialog.objectiveLabel')}
          </label>
          <textarea
            id="session-goal-objective"
            ref={inputRef}
            data-testid="goal-dialog-objective-input"
            rows={4}
            value={objective}
            disabled={saving}
            placeholder={t('goal.dialog.placeholder')}
            onChange={(e) => setObjective(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSave();
              }
            }}
            className="w-full resize-none rounded-xl border px-3 py-2.5 text-sm outline-none transition-colors focus:ring-1"
            style={{
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-primary)',
            }}
          />
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('goal.dialog.shortcutHint')}
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            data-testid="goal-dialog-advanced-toggle"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex cursor-pointer items-center gap-1 text-xs font-medium transition-colors"
            style={{ color: 'var(--mo-fg-secondary)' }}
          >
            {advancedOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <span>{t('goal.limits.advanced')}</span>
          </button>

          {advancedOpen && (
            <div
              className="space-y-2.5 rounded-xl border p-3"
              style={{
                backgroundColor: 'var(--mo-bg-canvas)',
                borderColor: 'var(--mo-border-default)',
              }}
            >
              <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('goal.limits.advancedHint')}
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs" style={{ color: 'var(--mo-fg-primary)' }}>
                  {t('goal.limits.maxTurns')}
                </span>
                <UiSelect
                  variant="field"
                  ariaLabel={t('goal.limits.maxTurns')}
                  value={limits.maxTurns == null ? UNLIMITED : String(limits.maxTurns)}
                  onChange={(v) =>
                    setLimits((cur) => ({ ...cur, maxTurns: v === UNLIMITED ? null : Number(v) }))
                  }
                  options={buildLimitOptions(
                    limits.maxTurns,
                    MAX_TURNS_PRESETS,
                    (n) => String(n),
                    noLimitLabel,
                  )}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs" style={{ color: 'var(--mo-fg-primary)' }}>
                  {t('goal.limits.budgetTokens')}
                </span>
                <UiSelect
                  variant="field"
                  ariaLabel={t('goal.limits.budgetTokens')}
                  value={limits.budgetTokens == null ? UNLIMITED : String(limits.budgetTokens)}
                  onChange={(v) =>
                    setLimits((cur) => ({
                      ...cur,
                      budgetTokens: v === UNLIMITED ? null : Number(v),
                    }))
                  }
                  options={buildLimitOptions(
                    limits.budgetTokens,
                    BUDGET_PRESETS,
                    formatTokenPreset,
                    noLimitLabel,
                  )}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs" style={{ color: 'var(--mo-fg-primary)' }}>
                  {t('goal.limits.noProgressLimit')}
                </span>
                <UiSelect
                  variant="field"
                  ariaLabel={t('goal.limits.noProgressLimit')}
                  value={
                    limits.noProgressLimit == null ? UNLIMITED : String(limits.noProgressLimit)
                  }
                  onChange={(v) =>
                    setLimits((cur) => ({
                      ...cur,
                      noProgressLimit: v === UNLIMITED ? null : Number(v),
                    }))
                  }
                  options={buildLimitOptions(
                    limits.noProgressLimit,
                    NO_PROGRESS_PRESETS,
                    (n) => String(n),
                    noLimitLabel,
                  )}
                />
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-500">
            {error}
          </div>
        )}
      </div>
    </UiModal>
  );
}
