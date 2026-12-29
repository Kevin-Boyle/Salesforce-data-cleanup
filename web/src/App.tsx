import { useEffect, type ReactNode } from 'react';
import { call } from './api.ts';
import { SummaryContext, useLoad, useRoute, type Route } from './hooks.ts';
import { Accounts } from './pages/Accounts.tsx';
import { Check } from './pages/Check.tsx';
import { Duplicates } from './pages/Duplicates.tsx';
import { Exact } from './pages/Exact.tsx';
import { Formats } from './pages/Formats.tsx';
import { Home } from './pages/Home.tsx';
import { Log } from './pages/Log.tsx';
import { Merge } from './pages/Merge.tsx';
import { People } from './pages/People.tsx';
import { Research } from './pages/Research.tsx';
import { Setup } from './pages/Setup.tsx';
import { Loading, Message } from './ui.tsx';

const PAGES: { name: string; label: string; show: (route: Route) => ReactNode }[] = [
    { name: '', label: 'Home', show: () => <Home /> },
    { name: 'duplicates', label: 'Duplicates', show: (route) => <Duplicates route={route} /> },
    { name: 'check', label: 'Check new records', show: () => <Check /> },
    { name: 'accounts', label: 'Accounts', show: (route) => <Accounts route={route} /> },
    { name: 'formats', label: 'Formats', show: () => <Formats /> },
    { name: 'research', label: 'Research', show: (route) => <Research route={route} /> },
    { name: 'people', label: 'People and sources', show: (route) => <People route={route} /> },
    { name: 'log', label: 'Change log', show: (route) => <Log route={route} /> },
    { name: 'setup', label: 'Setup', show: () => <Setup /> }
];

export function App() {
    const route = useRoute();
    const { data: summary, error, reload } = useLoad(() => call('summary'), []);
    const isScanning = summary?.scan?.isRunning === true;
    useEffect(() => {
        if (isScanning) {
            const timer = setInterval(() => { void reload(); }, 700);
            return () => clearInterval(timer);
        }
        return undefined;
    }, [isScanning, reload]);
    const name = route.path[0] ?? '';
    useEffect(() => { window.scrollTo(0, 0); }, [route.path.join('/')]);

    if (!summary) {
        return <main className="alone">{error ? <Message>{error}</Message> : <Loading />}</main>;
    }
    const current = name === 'merge' || name === 'exact' ? 'duplicates' : name;
    const page = PAGES.find((item) => item.name === current) ?? PAGES[0]!;
    const { org } = summary;
    const place = org.isDemo ? 'Sample data' : org.isSandbox ? 'Sandbox' : 'Production';
    const counts: Record<string, number> = { duplicates: summary.likelyAccounts + summary.likelyContacts + summary.likelyLeads, research: summary.toApprove };
    return (
        <SummaryContext value={{ summary, reload }}>
            <header className="side">
                <p className="product">Data cleanup</p>
                <nav aria-label="Main">
                    {PAGES.map((item) => (
                        <a key={item.name} href={`#/${item.name}`} aria-current={item === page ? 'page' : undefined}>
                            {item.label}
                            {(counts[item.name] ?? 0) > 0 && <span className="count">{counts[item.name]!.toLocaleString()}</span>}
                        </a>
                    ))}
                </nav>
                <div className="org">
                    <strong>{org.name}</strong>
                    <span className={`place place-${place.split(' ')[0]!.toLowerCase()}`}>{place}</span>
                    <span>{org.user}</span>
                    <span>{summary.changesEnabled ? 'Changes are on' : 'Changes are off'}</span>
                </div>
            </header>
            <main>
                {error && <Message>{error}</Message>}
                {name === 'merge' ? <Merge key={route.path.join('/')} route={route} /> : name === 'exact' ? <Exact key={route.path.join('/')} route={route} /> : page.show(route)}
            </main>
        </SummaryContext>
    );
}
