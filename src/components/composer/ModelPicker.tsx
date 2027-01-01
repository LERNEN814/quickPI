import type { PiModel, ThinkingLevel } from "../../types/pi";

interface ModelPickerProps {
  model: PiModel | null;
  availableModels: PiModel[];
  thinkingLevel: ThinkingLevel;
  availableThinkingLevels: ThinkingLevel[];
  attaching?: boolean;
  onSelectModel: (provider: string, modelId: string) => void;
  onSelectThinking: (level: ThinkingLevel) => void;
}

export function ModelPicker({
  model,
  availableModels,
  thinkingLevel,
  availableThinkingLevels,
  attaching = false,
  onSelectModel,
  onSelectThinking,
}: ModelPickerProps) {
  const currentValue = model ? `${model.provider}::${model.id}` : "";

  return (
    <div className="flex items-center gap-1.5">
      {attaching && (
        <span
          aria-label="Connecting Pi worker"
          title="Connecting Pi worker..."
          className="w-1.5 h-1.5 rounded-full bg-sky-400 qp-pulse-glow shrink-0"
        />
      )}
      <select
        aria-label="Model"
        value={currentValue}
        onChange={(e) => {
          const [provider, modelId] = e.target.value.split("::");
          if (provider && modelId) onSelectModel(provider, modelId);
        }}
        className="max-w-[190px] rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-mono-code text-slate-200 focus:outline-none focus:border-sky-400/50 cursor-pointer"
      >
        {availableModels.length === 0 ? (
          <option value="" className="bg-[#0A0F1B]">
            {model ? `${model.provider}/${model.id}` : "Default model"}
          </option>
        ) : (
          availableModels.map((m) => (
            <option
              key={`${m.provider}::${m.id}`}
              value={`${m.provider}::${m.id}`}
              className="bg-[#0A0F1B]"
            >
              {m.provider}/{m.name || m.id}
            </option>
          ))
        )}
      </select>

      <select
        aria-label="Thinking level"
        value={thinkingLevel}
        onChange={(e) => onSelectThinking(e.target.value as ThinkingLevel)}
        className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-mono-code text-sky-300 focus:outline-none focus:border-sky-400/50 cursor-pointer"
      >
        {availableThinkingLevels.map((lvl) => (
          <option key={lvl} value={lvl} className="bg-[#0A0F1B]">
            thinking: {lvl}
          </option>
        ))}
      </select>
    </div>
  );
}
