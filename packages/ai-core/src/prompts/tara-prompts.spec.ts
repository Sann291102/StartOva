import { describe, expect, it } from 'vitest';
import { CORE_GUARDRAILS } from './interfaces';
import {
  DEFAULT_PROMPT_TEMPLATES,
  TARA_PROMPT_IDS,
  createDefaultPromptLibrary,
} from './tara-prompts';

describe('createDefaultPromptLibrary', () => {
  it('registers every default Tara and planner template at boot', async () => {
    const lib = createDefaultPromptLibrary();
    const list = await lib.list();
    expect(list.length).toBe(DEFAULT_PROMPT_TEMPLATES.length);

    for (const id of Object.values(TARA_PROMPT_IDS)) {
      const tpl = await lib.get(id);
      expect(tpl).not.toBeNull();
      expect(tpl!.version).toBeGreaterThanOrEqual(1);
    }
  });

  it('embeds CORE_GUARDRAILS inside the core and planner templates', async () => {
    const lib = createDefaultPromptLibrary();
    const core = await lib.get(TARA_PROMPT_IDS.core);
    const planner = await lib.get(TARA_PROMPT_IDS.planner);

    for (const rule of CORE_GUARDRAILS) {
      expect(core?.template).toContain(rule);
      expect(planner?.template).toContain(rule);
    }
  });

  it('renders tara.core with delimited persona name and rejects missing vars', async () => {
    const lib = createDefaultPromptLibrary();
    const rendered = await lib.render(TARA_PROMPT_IDS.core, {
      personaName: 'Nova',
      specialist: 'structure',
      marketEvidence: 'none',
      pageContext: 'none reported',
      modeGuidance: 'Observe only.',
    });
    expect(rendered).toContain('<<<Nova>>>');
    expect(rendered).toContain('SPECIALIST LENS: structure');
    await expect(lib.render(TARA_PROMPT_IDS.core, { personaName: 'Nova' })).rejects.toThrow(/missing variables/i);
  });
});
