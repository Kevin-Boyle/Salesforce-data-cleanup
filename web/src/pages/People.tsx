import { call } from '../api.ts';
import { goTo, linkTo, useLoad, useSummary, type Route } from '../hooks.ts';
import { Loading, Message, Tabs } from '../ui.tsx';

const PERIODS = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '', label: 'All time' }];

export function People({ route }: { route: Route }) {
    const { summary } = useSummary();
    const days = route.search.get('days') ?? '';
    const { data, error } = useLoad(() => call('listPeople', Number(days) || null), [days, summary.lastScan]);
    const most = Math.max(1, ...(data ?? []).map((person) => person.created));
    return (
        <>
            <div className="heading">
                <h1>People</h1>
                <Tabs label="Accounts created in" items={PERIODS} value={days} onChange={(value) => goTo('people', { days: value })} />
            </div>
            <p>Who creates accounts, how good those accounts are now, and who owns them. A data import counts for the person who ran it.</p>
            {error && <Message>{error}</Message>}
            {!data && !error && <Loading />}
            {data?.length === 0 && <p className="empty">There are no results yet. Start a scan on the Home page.</p>}
            {data && data.length > 0 && (
                <div className="wide">
                    <table className="list people">
                        <thead>
                            <tr>
                                <th scope="col">Person</th><th scope="col">Accounts created</th><th scope="col" className="numeric">Average score</th>
                                <th scope="col" className="numeric">Created with D or F</th><th scope="col" className="numeric">Accounts owned</th><th scope="col" className="numeric">Owned with D or F</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.map((person) => (
                                <tr key={person.id}>
                                    <th scope="row">{person.name}{!person.isActive && <span className="quiet"> Not active</span>}</th>
                                    <td>
                                        <span className="bar-row">
                                            <a href={linkTo('accounts', { creator: person.id, days })}>{person.created.toLocaleString()}</a>
                                            <span className="bar" style={{ width: `${(person.created / most) * 100}%` }}><span style={{ width: `${person.created ? (person.createdPoor / person.created) * 100 : 0}%` }} /></span>
                                        </span>
                                    </td>
                                    <td className="numeric">{person.createdScore ?? ''}</td>
                                    <td className="numeric"><Poor count={person.createdPoor} total={person.created} link={linkTo('accounts', { creator: person.id, days, grade: 'D,F' })} /></td>
                                    <td className="numeric"><a href={linkTo('accounts', { owner: person.id })}>{person.owned.toLocaleString()}</a></td>
                                    <td className="numeric"><Poor count={person.ownedPoor} total={person.owned} link={linkTo('accounts', { owner: person.id, grade: 'D,F' })} /></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </>
    );
}

function Poor({ count, total, link }: { count: number; total: number; link: string }) {
    return total === 0 ? null : <><a href={link}>{count.toLocaleString()}</a> <span className="quiet">{Math.round((count / total) * 100)}%</span></>;
}
