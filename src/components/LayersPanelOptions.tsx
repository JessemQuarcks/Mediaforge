import type { LayersPanelPrefs, ThumbBackground, ThumbSize } from "../lib/workspace";
import { DEFAULT_LAYERS_PANEL, THUMB_PX } from "../lib/workspace";
import { thumbBackdrop } from "../lib/layerPanel";
import { Button, ColorInput, SegmentedControl, Toggle } from "./controls";
import { Modal } from "./Dialogs";
import { tr } from "../i18n";
import { ResetToDefaults } from "./ResetToDefaults";
import { sameSettings } from "../lib/sameSettings";

const SIZES: { label: string; value: ThumbSize }[] = [
  { get label() { return tr("common.none"); }, value: "none" },
  { get label() { return tr("common.small"); }, value: "small" },
  { get label() { return tr("common.medium"); }, value: "medium" },
  { get label() { return tr("common.large"); }, value: "large" },
];

const BACKGROUNDS: { label: string; value: ThumbBackground; title: string }[] = [
  { get label() { return tr("layersPanelOptions.checker"); }, value: "checker", get title() { return tr("layersPanelOptions.aCheckerboardShowsThroughTransparentParts"); } },
  { get label() { return tr("common.white"); }, value: "light", get title() { return tr("layersPanelOptions.whiteBehindTransparentParts"); } },
  { get label() { return tr("common.black"); }, value: "dark", get title() { return tr("layersPanelOptions.blackBehindTransparentParts"); } },
  { get label() { return tr("common.colour"); }, value: "custom", get title() { return tr("layersPanelOptions.aColourOfYourOwnBehind"); } },
];

/** Layers panel options, as Photoshop's Panel Options: thumbnail size, contents and backdrop. */
const LayersPanelOptions = ({
  options,
  onChange,
  onClose,
}: {
  options: LayersPanelPrefs;
  onChange: (patch: Partial<LayersPanelPrefs>) => void;
  onClose: () => void;
}) => {
  const backdrop = thumbBackdrop(options.thumbBackground, options.thumbColor);
  const size = THUMB_PX[options.thumbSize];
  return (
    <Modal title={tr("layersPanelOptions.layersPanelOptions")} onClose={onClose} width="24rem">
      <div className="flex flex-col gap-4">
        <SegmentedControl label={tr("layersPanelOptions.thumbnailSize")} value={options.thumbSize} options={SIZES} onChange={(thumbSize) => onChange({ thumbSize })} />
        <SegmentedControl
          label={tr("layersPanelOptions.thumbnailShows")}
          value={options.thumbContent}
          options={[
            { label: tr("layersPanelOptions.layerBounds"), value: "layer", title: tr("layersPanelOptions.justTheLayerAsLargeFits") },
            { label: tr("layersPanelOptions.entireLabel"), value: "document", title: tr("layersPanelOptions.theLayerWhereItSitsOn") },
          ]}
          onChange={(thumbContent) => onChange({ thumbContent })}
        />
        <SegmentedControl
          label={tr("layersPanelOptions.thumbnailBackground")}
          value={options.thumbBackground}
          options={BACKGROUNDS}
          onChange={(thumbBackground) => onChange({ thumbBackground })}
        />
        {options.thumbBackground === "custom" && (
          <ColorInput
            label={tr("common.backgroundColour")}
            value={options.thumbColor}
            onChange={(thumbColor) => {
              if (/^#[0-9a-f]{6}$/i.test(thumbColor)) onChange({ thumbColor });
            }}
          />
        )}
        {size > 0 && (
          <div className="flex items-center gap-3 text-[11px] text-[var(--text-faint)]">
            <span
              aria-hidden="true"
              className={`shrink-0 rounded-[3px] border border-[var(--border-strong)] ${backdrop.className}`}
              style={{ width: size, height: size, ...backdrop.style }}
            />
            {tr("layersPanelOptions.thumbnailsAreThisSizeOnBackground")}
          </div>
        )}
        <Toggle
          label={tr("layersPanelOptions.blendModeAndOpacityOnEvery")}
          checked={options.showBlending}
          onChange={(showBlending) => onChange({ showBlending })}
        />
        <p className="text-[11px] leading-snug text-[var(--text-faint)]">
          {tr("layersPanelOptions.toColourALayerOrGroup")}
        </p>
        <div className="flex justify-between">
          <ResetToDefaults atDefaults={sameSettings(options, DEFAULT_LAYERS_PANEL)} onReset={() => onChange({ ...DEFAULT_LAYERS_PANEL })} />
          <Button variant="primary" onClick={onClose}>
            {tr("common.done")}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default LayersPanelOptions;
