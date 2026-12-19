/**
 * One-time move of browser storage from the pre-StartOva key names.
 *
 * Every key the web app keeps in localStorage / sessionStorage was renamed
 * from its TradeW-era name. Without this, the rename would sign every browser
 * out and drop its saved theme, layout, trade basket and voice preferences.
 *
 * It runs as the FIRST inline script in <head> (see app/layout.tsx), before
 * the theme and session-redirect scripts and before React hydrates, so every
 * reader only ever sees the new names. For each pair it copies the old value
 * across when the new key is empty, then deletes the old key, so after the
 * first visit the old names are gone from the browser. Wrapped in try/catch
 * because storage access throws in some private-browsing modes.
 *
 * This is the only place the old names appear in the web app; delete this file
 * and its <script> tag once no browser can still hold them.
 */

/** [old key, new key]. */
export const STORAGE_KEY_MOVES: ReadonlyArray<readonly [string, string]> = [
  ['tradew_token', 'startova_token'],
  ['tradew_refresh_token', 'startova_refresh_token'],
  ['tradew_tab_claimed', 'startova_tab_claimed'],
  ['tradew-workspace-v1', 'startova-workspace-v1'],
  ['tradew-trade-basket-v1', 'startova-trade-basket-v1'],
  ['tradew-candle-colors-v1', 'startova-candle-colors-v1'],
  ['tradew-sentinel-watch-v1', 'startova-sentinel-watch-v1'],
  ['tradew_ai_persona_name', 'startova_ai_persona_name'],
  ['tradew_wake_word_enabled', 'startova_wake_word_enabled'],
  ['tradew_voice_out_enabled', 'startova_voice_out_enabled'],
];

export const STORAGE_MIGRATION_SCRIPT = `(function(){var m=${JSON.stringify(STORAGE_KEY_MOVES)};function mv(s){try{for(var i=0;i<m.length;i++){var v=s.getItem(m[i][0]);if(v===null)continue;if(s.getItem(m[i][1])===null)s.setItem(m[i][1],v);s.removeItem(m[i][0]);}}catch(e){}}try{mv(window.localStorage);}catch(e){}try{mv(window.sessionStorage);}catch(e){}})();`;
