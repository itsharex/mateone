import { translate } from '../../i18n';
import { getConnectionConfig } from '../../lib/connection';
import {
  streamLocalCliTurn,
  streamLocalModelChat,
  type LocalCliHarnessInfo,
} from '../../lib/localRuntime';
import type { LocalCliPeerPref } from '../models/modelPrefs';
import type { WorkspacePermissionMode } from './permissionModes';
import type { DiscoveredLocalModel } from './workspaceTypes';

const CLI_PREFERENCE_ORDER = [
  'codex',
  'claude-code',
  'kimi-code',
  'deepseek-harness',
  'gemini-cli',
  'opencode',
  'qwen-code',
  'qoder',
  'codebuddy',
  'workbuddy',
  'taiyi',
];

export interface EnginePromptResult {
  text: string;
  engine: string;
  inputTokens: number;
  outputTokens: number;
}

function pickReadyEngine(
  preferredHarness: string,
  cliHarnesses: LocalCliHarnessInfo[],
  cliPrefsMap: Record<string, LocalCliPeerPref>,
  localModels: DiscoveredLocalModel[],
): { cli?: LocalCliHarnessInfo; localModel?: DiscoveredLocalModel } {
  const isEnabled = (h: LocalCliHarnessInfo) =>
    h.available && cliPrefsMap[h.kind]?.enabled !== false;
  const isReady = (h: LocalCliHarnessInfo) =>
    isEnabled(h) && (h.loggedIn || cliPrefsMap[h.kind]?.credentialMode === 'bridge');

  const preferred = cliHarnesses.find((h) => h.kind === preferredHarness);
  const chosenCli =
    (preferred && isReady(preferred) ? preferred : null) ??
    (preferred && isEnabled(preferred) ? preferred : null) ??
    CLI_PREFERENCE_ORDER.map((k) => cliHarnesses.find((h) => h.kind === k && isReady(h))).find(
      Boolean,
    ) ??
    cliHarnesses.find((h) => isReady(h));

  if (chosenCli) return { cli: chosenCli };
  return { localModel: localModels[0] };
}

export async function runSingleEnginePrompt(params: {
  preferredHarness: string;
  preferredModel?: string | null;
  cwd: string;
  permissionMode?: WorkspacePermissionMode;
  systemPrompt: string;
  userPrompt: string;
  cliHarnesses: LocalCliHarnessInfo[];
  cliPrefsMap: Record<string, LocalCliPeerPref>;
  localModels: DiscoveredLocalModel[];
  isZh?: boolean;
  locale?: string;
  signal: AbortSignal;
  onDelta?: (delta: string) => void;
  onToolActivity?: () => void;
}): Promise<EnginePromptResult> {
  const {
    preferredHarness,
    preferredModel,
    cwd,
    permissionMode = 'default',
    systemPrompt,
    userPrompt,
    cliHarnesses,
    cliPrefsMap,
    localModels,
    isZh,
    locale,
    signal,
    onDelta,
    onToolActivity,
  } = params;
  const effLocale = locale ?? (isZh ? 'zh-CN' : 'en');

  const picked = pickReadyEngine(preferredHarness, cliHarnesses, cliPrefsMap, localModels);
  if (picked.cli) {
    const pref = cliPrefsMap[picked.cli.kind];
    const credMode = pref?.credentialMode === 'bridge' ? 'bridge' : 'native';
    let collected = '';
    const combinedPrompt = systemPrompt.trim() ? `${systemPrompt.trim()}\n\n${userPrompt}` : userPrompt;
    const summary = await streamLocalCliTurn(
      {
        harnessKind: picked.cli.kind,
        cwd,
        prompt: combinedPrompt,
        interactivePermissions: false,
        model: preferredModel || pref?.defaultModel || undefined,
        binaryPath: pref?.customBinaryPath?.trim() || undefined,
        permissionMode,
        credentialMode: credMode,
        baseUrl: credMode === 'bridge' ? getConnectionConfig().localBridgeUrl : undefined,
        signal,
      },
      {
        onDelta: (d) => {
          collected += d;
          onDelta?.(d);
        },
        onToolCall: () => onToolActivity?.(),
      },
    );
    const finalOut = (collected || summary.finalText).trim();
    if (!finalOut) {
      throw new Error(`${picked.cli.kind} finished without text output.`);
    }
    return {
      text: finalOut,
      engine: `local-cli/${picked.cli.kind}`,
      inputTokens: summary.inputTokens,
      outputTokens: summary.outputTokens,
    };
  }

  if (picked.localModel) {
    const res = await streamLocalModelChat({
      baseUrl: picked.localModel.baseUrl,
      model: preferredModel || picked.localModel.id,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      signal,
      onDelta,
    });
    return {
      text: res.content.trim(),
      engine: res.engine,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
    };
  }

  throw new Error(translate(effLocale, 'orca.exec.noLocalCli', { harness: preferredHarness }));
}
