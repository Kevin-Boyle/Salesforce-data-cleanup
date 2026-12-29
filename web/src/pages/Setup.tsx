import { useState } from 'react';
import type { Choice, Settings, Setup as SetupData } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { useAction, useLoad, useSummary } from '../hooks.ts';
import { Loading, Message } from '../ui.tsx';

export function Setup() {
    const { data, error } = useLoad(() => call('readSetup'), []);
    return (
        <>
            <div className="heading"><h1>Setup</h1></div>
            {error && <Message>{error}</Message>}
            {!data && !error && <Loading />}
            {data && <SetupForm setup={data} />}
        </>
    );
}

function SetupForm({ setup }: { setup: SetupData }) {
    const { summary, reload } = useSummary();
    const { org } = summary;
    const [settings, setSettings] = useState(setup.settings);
    const [isSaved, setSaved] = useState(false);
    const [keyResult, setKeyResult] = useState<{ problem: string | null } | null>(null);
    const save = useAction();
    const check = useAction();
    const change = (part: Partial<Settings>) => {
        setSettings({ ...settings, ...part });
        setSaved(false);
    };
    const fieldChoice = (name: keyof SetupData['suggestions'], label: string, choices: Choice[]) => {
        const suggestion = setup.suggestions[name];
        return (
            <label className="field">{label}
                <select value={settings[name] ?? ''} onChange={(event) => change({ [name]: event.target.value || null })}>
                    <option value="">Do not use</option>
                    {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                </select>
                {!settings[name] && suggestion && (
                    <button type="button" className="link" onClick={() => change({ [name]: suggestion })}>Use {choices.find((choice) => choice.value === suggestion)?.label}</button>
                )}
            </label>
        );
    };
    return (
        <form className="setup" onSubmit={(event) => {
            event.preventDefault();
            void save.run(async () => { await call('saveSetup', settings); await reload(); setSaved(true); });
        }}>
            <section>
                <h2>Changes in Salesforce</h2>
                <label className="option"><input type="checkbox" checked={settings.changesEnabled} onChange={(event) => change({ changesEnabled: event.target.checked })} /> Let the app change records in {org.name}</label>
                <p className="quiet">
                    {org.isDemo ? 'This is sample data in the memory of this computer. ' : org.isSandbox ? 'This is a sandbox. ' : 'This is a production org. Try the app in a sandbox first. '}
                    Without this, the app reads data but it cannot merge, move, delete or save anything.
                </p>
            </section>
            <section>
                <h2>Extra fields</h2>
                <p className="quiet">Each org has its own names for these fields. A new choice changes the results at the next scan.</p>
                {fieldChoice('accountLinkedInField', 'LinkedIn page of an account', setup.accountTextFields)}
                {fieldChoice('contactLinkedInField', 'LinkedIn profile of a contact', setup.contactTextFields)}
                {fieldChoice('alternateEmailField', 'Second email of a contact', setup.contactEmailFields)}
                <label className="field">Days that count as recent activity
                    <input type="number" min={1} max={3650} required value={settings.activeDays || ''} onChange={(event) => change({ activeDays: Number(event.target.value) })} />
                </label>
            </section>
            <section>
                <h2>Research with Claude</h2>
                <label className="option"><input type="checkbox" checked={settings.researchEnabled} onChange={(event) => change({ researchEnabled: event.target.checked })} /> Use research</label>
                <p className="quiet">
                    {org.isDemo
                        ? 'The sample data uses fixed answers. It does not contact Claude, and it costs nothing.'
                        : 'Each request has a cost. The app reads the Claude key when it needs it, and does not put it in its data file.'}
                </p>
                {!org.isDemo && (setup.saveKeyCommand
                    ? <p className="quiet">To save a key in the secure storage of this computer, run this command in the terminal. It asks for the key: <code>{setup.saveKeyCommand}</code></p>
                    : <p className="quiet">Sign in with "ant auth login" in the terminal, or set ANTHROPIC_API_KEY before you start the app.</p>)}
                <label className="field">Highest spending limit for one run, in USD
                    <input type="number" min={0.1} max={1000} step="any" required value={settings.researchLimit || ''} onChange={(event) => change({ researchLimit: Number(event.target.value) })} />
                </label>
                <button type="button" disabled={check.isBusy} onClick={() => check.run(async () => setKeyResult({ problem: await call('checkClaudeKey') }))}>Check the key</button>
                {keyResult && <Message kind={keyResult.problem ? 'bad' : 'good'}>{keyResult.problem ?? 'The key works.'}</Message>}
            </section>
            {save.error && <Message>{save.error}</Message>}
            {isSaved && <Message kind="good">The settings are saved.</Message>}
            <div className="buttons"><button type="submit" className="primary" disabled={save.isBusy}>Save</button></div>
            <p className="quiet">{setup.dataFile === ':memory:' ? 'The sample data goes away when you stop the app.' : `The scan results, your decisions and the change log are in ${setup.dataFile}. This file has names and email addresses from Salesforce.`}</p>
        </form>
    );
}
