// Calls the model chosen in settings through a connection profile (only its API, model and key are used).
// Adapted from Shiro Rulebooks' judge.
import { extractJson } from './logic.js';
import { ctx, settings } from './state.js';

export function profiles() {
    try { return ctx().ConnectionManagerRequestService.getSupportedProfiles() || []; } catch { return []; }
}

export function profileLabel(id) {
    const p = profiles().find(x => x.id === id);
    return p ? `${p.name}${p.model ? ` (${p.model})` : ''}` : '';
}

function isChatCompletion(profileId) {
    try {
        const svc = ctx().ConnectionManagerRequestService;
        return svc.validateProfile(svc.getProfile(profileId)).selected === 'openai';
    } catch { return false; }
}

const EFFORT = { off: 'none', minimal: 'minimal', low: 'low' };
export const errText = (err) => err?.cause?.message || err?.message || String(err);

function explainRefusal(err) {
    if (!/^bad request$/i.test(errText(err).trim())) return err;
    return new Error('Bad Request: the provider refused the request. SillyTavern only passes on that label; the reason is in SillyTavern\'s server log (search it for "Chat completion request error").');
}

export async function callModel(messages, { signal } = {}) {
    const s = settings();
    if (!s.profileId) throw new Error('Choose a model for the phone in Extensions → Shiro Phone.');
    const svc = ctx().ConnectionManagerRequestService;
    if (!svc) throw new Error('The Connection Manager extension is needed to call the model.');
    const prompt = svc.constructPrompt(messages, s.profileId);
    const max = Number(s.maxTokens) || 6000;
    const payload = { temperature: 0.1 };
    if (isChatCompletion(s.profileId) && EFFORT[s.reasoning]) Object.assign(payload, { reasoning_effort: EFFORT[s.reasoning], include_reasoning: false });
    const opts = { stream: false, extractData: true, includePreset: false, includeInstruct: true, signal };
    const send = async (p) => {
        const res = await svc.sendRequest(s.profileId, prompt, max, opts, p);
        return typeof res === 'string' ? res : String(res?.content ?? '');
    };
    try {
        return await send(payload);
    } catch (err) {
        if (signal?.aborted) throw err;
        if (payload.reasoning_effort && /reason|effort|thinking|bad request/i.test(errText(err))) {
            const { reasoning_effort: _r, include_reasoning: _i, ...rest } = payload;
            try { return await send(rest); } catch (err2) { throw explainRefusal(err2); }
        }
        throw explainRefusal(err);
    }
}

const CUT_OFF = 'The answer was cut off before the JSON ended. Raise "Max tokens" or lower "Messages per batch" in the Shiro Phone settings.';

/** Calls the model and reads its JSON; a malformed answer is retried once. */
export async function callForJson(messages, opts = {}) {
    let raw = await callModel(messages, opts);
    try {
        return extractJson(raw);
    } catch (err) {
        if (err.message.includes('incomplete')) throw new Error(CUT_OFF);
        if (opts.signal?.aborted) throw err;
        const again = [...messages, { role: 'assistant', content: raw }, { role: 'user', content: 'That was not valid JSON. Reply with the JSON object only, nothing else.' }];
        raw = await callModel(again, opts);
        try { return extractJson(raw); } catch (err2) {
            throw new Error(err2.message.includes('incomplete') ? CUT_OFF : `The answer wasn't valid JSON, twice: ${err2.message}`);
        }
    }
}
