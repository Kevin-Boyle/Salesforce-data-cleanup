import { call } from '../api.ts';
import { ageOf, linkTo, nameOfObject, plural, useAction, useSummary } from '../hooks.ts';
import { LETTERS, Message } from '../ui.tsx';

export function Home() {
    const { summary, reload } = useSummary();
    const { scan, grades, earlier } = summary;
    const action = useAction();
    const startScan = () => action.run(async () => {
        await call('startScan');
        await reload();
    });
    const poor = grades.D + grades.F;
    const exact = (['Account', 'Contact', 'Lead'] as const).map((objectName) => ({
        count: summary.exactPairs[objectName], one: `pair of ${nameOfObject(objectName)}s is an exact match`, many: `pairs of ${nameOfObject(objectName)}s are exact matches`,
        link: linkTo(`exact/${objectName}`), action: 'Approve together'
    }));
    const tasks = [
        ...exact,
        { count: summary.likelyAccounts, one: 'pair of accounts is a likely duplicate', many: 'pairs of accounts are likely duplicates', link: linkTo('duplicates/Account', { strength: 'Likely' }), action: 'Compare' },
        { count: summary.likelyContacts, one: 'pair of contacts is a likely duplicate', many: 'pairs of contacts are likely duplicates', link: linkTo('duplicates/Contact', { strength: 'Likely' }), action: 'Compare' },
        { count: summary.likelyLeads, one: 'pair of leads is a likely duplicate', many: 'pairs of leads are likely duplicates', link: linkTo('duplicates/Lead', { strength: 'Likely' }), action: 'Compare' },
        { count: summary.leadMatches, one: 'lead likely belongs to a contact or an account', many: 'leads likely belong to a contact or an account', link: linkTo('duplicates/LeadMatch', { strength: 'Likely' }), action: 'Open the list' },
        { count: summary.formats, one: 'value has more than one spelling', many: 'values have more than one spelling', link: linkTo('formats'), action: 'Open the list' },
        { count: summary.toApprove, one: 'account has research to approve', many: 'accounts have research to approve', link: linkTo('research'), action: 'Read' },
        { count: poor, one: 'account has a grade of D or F', many: 'accounts have a grade of D or F', link: linkTo('accounts', { grade: 'D,F' }), action: 'Open the list' },
        { count: summary.newAccounts7, one: 'account is new in the last 7 days', many: 'accounts are new in the last 7 days', link: linkTo('accounts', { days: 7, order: 'newest' }), action: 'Open the list' },
        { count: summary.newAccounts30, one: 'account is new in the last 30 days', many: 'accounts are new in the last 30 days', link: linkTo('people', { days: 30 }), action: 'See who made them' }
    ].filter((task) => task.count > 0);
    return (
        <>
            <div className="heading">
                <h1>Home</h1>
                <div className="scan">
                    <span>{summary.lastScan ? `Last scan ${ageOf(summary.lastScan)}` : 'No scan yet'}</span>
                    <button type="button" className="primary" disabled={scan?.isRunning || action.isBusy} onClick={startScan}>Scan now</button>
                </div>
            </div>
            {scan?.isRunning && (
                <div className="progress" role="status">
                    <span>{scan.step}{scan.total > 0 && `: ${scan.done.toLocaleString()} of ${scan.total.toLocaleString()}`}</span>
                    <progress max={scan.total || undefined} value={scan.total ? scan.done : undefined} />
                </div>
            )}
            {(action.error || scan?.error) && <Message>The scan did not finish. {action.error ?? scan?.error}</Message>}
            {!summary.lastScan && !scan?.isRunning && (
                <Message kind="info">Start with a scan. It reads accounts, contacts, leads, opportunities and users, and it changes nothing in Salesforce.</Message>
            )}
            {!summary.changesEnabled && summary.lastScan && (
                <Message kind="info">You can look at everything, but changes are turned off for this org. <a href="#/setup">Turn them on in Setup</a></Message>
            )}
            {summary.lastScan && (
                <>
                    <section>
                        <h2>To do</h2>
                        {tasks.length === 0 && <p>There is nothing to do.</p>}
                        <ul className="tasks">
                            {tasks.map((task) => (
                                <li key={task.many}>
                                    <span className="number">{task.count.toLocaleString()}</span>
                                    <span>{task.count === 1 ? task.one : task.many}</span>
                                    <a href={task.link}>{task.action}</a>
                                </li>
                            ))}
                        </ul>
                    </section>
                    <section>
                        <h2>Grades of {plural(summary.accounts, 'account')}</h2>
                        <div className="grade-bar" aria-hidden="true">
                            {LETTERS.filter((letter) => grades[letter] > 0).map((letter) => (
                                <span key={letter} className={`grade-${letter}`} style={{ flexGrow: grades[letter] }} />
                            ))}
                        </div>
                        <ul className="grade-list">
                            {LETTERS.map((letter) => {
                                const change = earlier ? grades[letter] - earlier.grades[letter] : 0;
                                return (
                                    <li key={letter}>
                                        <a href={linkTo('accounts', { grade: letter })}>
                                            <span className={`grade grade-${letter}`}>{letter}</span>
                                            <strong>{grades[letter].toLocaleString()}</strong>
                                        </a>
                                        {change !== 0 && <span className="quiet">{change > 0 ? `${change} more` : `${-change} fewer`} than {ageOf(earlier!.at)}</span>}
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                </>
            )}
        </>
    );
}
