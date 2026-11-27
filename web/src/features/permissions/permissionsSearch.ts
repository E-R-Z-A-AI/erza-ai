import type { LayerView } from '../../../../contracts/api.ts';
import { hasWords } from '../../shared/searchWords.ts';
import { LAYER_TITLE } from './copy.ts';

const TEST_WORDS = 'test a request tool command path persona unattended check what would meet';

export const matchesLayer = (view: LayerView, words: string) => hasWords(`${LAYER_TITLE[view.layer]} ${view.summary} ${view.items.map((i) => i.text).join(' ')}`, words);
export const matchesTest = (words: string) => hasWords(TEST_WORDS, words);
export const matchesClosing = (closing: { summary: string; items: { text: string }[] }, words: string) => hasWords(`when nobody is there ${closing.summary} ${closing.items.map((i) => i.text).join(' ')}`, words);
