import { useState } from 'react';
import type { LogEntry } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { goTo, plural, timeOf, useAction, useLoad, useSummary, type Route } from '../hooks.ts';
import { Dialog, Loading, Message, Notes, Pager } from '../ui.tsx';

const PAGE_SIZE = 50;
const STATUS = { Started: 'In progress', Completed: 'Done', Check: 'Done, look at it', Failed: 'Nothing changed', Restored: 'Put back' };

export function Log({ route }: { route: Route }) {
    const { summary, reload: reloadSummary } = useSummary();
    const page = Number(route.search.get('page') ?? 0);
    const { data, error, reload } = useLoad(() => call('listLog', page), [page]);
    const [restoring, setRestoring] = useState<LogEntry | null>(null);
    const [result, setResult] = useState<string[] | null>(null);
    const [clearing, setClearing] = useState(false);
    const [cleared, setCleared] = useState<number | null>(null);
    const action = useAction();
    const save = async () => {
        const url = URL.createObjectURL(new Blob([await call('exportLog')], { type: 'text/csv' }));
        const link = Object.assign(document.createElement('a'), { href: url, download: `change-log-${new Date().toISOString().slice(0, 10)}.csv` });
        link.click();
        URL.revokeObjectURL(url);
    };
    // The file is saved first. If that fails, the app does not clear the log.
    const saveAndClear = () => action.run(async () => {
        await save();
        setCleared(await call('clearLog'));
        setClearing(false);
        setResult(null);
        goTo('log');
        await reload();
    });
    const restore = () => action.run(async () => {
        const { notes } = await call('restore', restoring!.id);
        setRestoring(null);
        setResult(notes);
        await Promise.all([reload(), reloadSummary()]);
    });
    return (
        <>
            <div className="heading">
                <h1>Change log</h1>
                <div className="buttons">
                    <button type="button" disabled={!data?.total || action.isBusy} onClick={() => action.run(save)}>Save the log for a spreadsheet</button>
                    <button type="button" disabled={!data?.total || action.isBusy} onClick={() => { action.clearError(); setClearing(true); }}>Save and clear the log</button>
                </div>
            </div>
            <p>Every change that this app made from this computer. You can put most of them back.</p>
            {error && <Message>{error}</Message>}
            {result && <Message kind={result.length > 0 ? 'warn' : 'good'}>The change is put back.<Notes notes={result} /></Message>}
            {action.error && !restoring && !clearing && <Message>{action.error}</Message>}
            {cleared !== null && <Message kind="good">The app saved the file and removed {plural(cleared, 'entry', 'entries')} from the change log.</Message>}
            {!data && !error && <Loading />}
            {data?.total === 0 && <p className="empty">There are no changes yet.</p>}
            {data && data.total > 0 && (
                <div className="wide">
                    <table className="list">
                        <thead><tr><th scope="col">Time</th><th scope="col">Change</th><th scope="col">Person</th><th scope="col">Result</th><th><span className="hidden">Actions</span></th></tr></thead>
                        <tbody>
                            {data.rows.map((entry) => (
                                <tr key={entry.id}>
                                    <td className="nowrap">{timeOf(entry.at)}</td>
                                    <td>{entry.summary}<Notes notes={entry.notes} /></td>
                                    <td className="nowrap">{entry.person}</td>
                                    <td className={`status-${entry.status.toLowerCase()}`}>{STATUS[entry.status]}</td>
                                    <td>{entry.canRestore && <button type="button" disabled={!summary.changesEnabled} onClick={() => { action.clearError(); setRestoring(entry); }}>Put back</button>}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {data && <Pager page={page} size={PAGE_SIZE} total={data.total} onChange={(next) => goTo('log', { page: next || null })} />}
            {clearing && (
                <Dialog title="Save and clear the change log?" onClose={() => { if (!action.isBusy) { setClearing(false); } }}>
                    <p>The app saves a file with the list of changes. Then it removes all {plural(data?.total ?? 0, 'entry', 'entries')} from this computer, with the copies of records that it kept for them.</p>
                    <p>After this, the app cannot put these changes back. Nothing changes in Salesforce. Records in the Salesforce Recycle Bin stay there.</p>
                    {action.error && <Message>{action.error}</Message>}
                    <div className="buttons">
                        <button type="button" disabled={action.isBusy} onClick={() => setClearing(false)}>Cancel</button>
                        <button type="button" className="primary" disabled={action.isBusy} onClick={saveAndClear}>{action.isBusy ? 'Clearing…' : 'Save and clear'}</button>
                    </div>
                </Dialog>
            )}
            {restoring && (
                <Dialog title="Put this change back?" onClose={() => { if (!action.isBusy) { setRestoring(null); } }}>
                    <p>{restoring.summary}</p>
                    <p>The app keeps changes that people made later. It cannot stop emails or automations that already ran, and automations can run again.</p>
                    {action.error && <Message>{action.error}</Message>}
                    <div className="buttons">
                        <button type="button" disabled={action.isBusy} onClick={() => setRestoring(null)}>Cancel</button>
                        <button type="button" className="primary" disabled={action.isBusy} onClick={restore}>{action.isBusy ? 'Putting back…' : 'Put back'}</button>
                    </div>
                </Dialog>
            )}
        </>
    );
}
