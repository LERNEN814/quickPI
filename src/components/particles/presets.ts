import type { ParticlePreset } from "../../types/quickpi";

export interface ParticlePresetConfig {
  id: ParticlePreset;
  name: string;
  tagline: string;
  bg: string;
  panelBg: string;
  border: string;
  accent: string;
  secondary: string;
  showGrid: boolean;
  baseCount: number;
  linkDist: number;
}

export const PARTICLE_PRESETS: Record<ParticlePreset, ParticlePresetConfig> = {
  constellation: {
    id: "constellation",
    name: "Neural Constellation",
    tagline: "Deep obsidian-navy with subtle linked nodes & ice-cyan glow",
    bg: "#070A11",
    panelBg: "rgba(9, 13, 22, 0.94)",
    border: "rgba(56, 189, 248, 0.22)",
    accent: "#38BDF8",
    secondary: "#818CF8",
    showGrid: false,
    baseCount: 42,
    linkDist: 105,
  },
  telemetry: {
    id: "telemetry",
    name: "Cyber Telemetry",
    tagline: "Pure OLED black, subtle coordinate grid & rising data particles",
    bg: "#040508",
    panelBg: "rgba(6, 9, 15, 0.95)",
    border: "rgba(34, 211, 238, 0.3)",
    accent: "#22D3EE",
    secondary: "#C084FC",
    showGrid: true,
    baseCount: 50,
    linkDist: 68,
  },
  pulse: {
    id: "pulse",
    name: "Quantum Pulse",
    tagline: "Soft charcoal Codex dark with focal orbital stardust halo",
    bg: "#0B0D12",
    panelBg: "rgba(13, 16, 24, 0.94)",
    border: "rgba(129, 140, 248, 0.22)",
    accent: "#818CF8",
    secondary: "#34D399",
    showGrid: false,
    baseCount: 34,
    linkDist: 0,
  },
  off: {
    id: "off",
    name: "Static / Off",
    tagline: "Zero particle motion for distraction-free or battery-saving mode",
    bg: "#070A11",
    panelBg: "rgba(9, 13, 22, 0.98)",
    border: "rgba(148, 163, 184, 0.16)",
    accent: "#38BDF8",
    secondary: "#818CF8",
    showGrid: false,
    baseCount: 0,
    linkDist: 0,
  },
};
