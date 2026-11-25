import { settings } from '../../shared/settings.ts';
import type { Spacing } from './layout.ts';

export const SPACING: Spacing = { nodeGap: settings.builderLayoutNodeGapPx, rankGap: settings.builderLayoutRankGapPx, width: settings.builderNodeWidthPx, agentWidth: settings.builderAgentWidthPx, labelWidth: settings.builderLabelMaxPx, grid: settings.builderGridPx };
