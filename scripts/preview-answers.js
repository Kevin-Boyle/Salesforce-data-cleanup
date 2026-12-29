/** Gives the pages recorded answers in place of the app. Only the preview uses this file. */
{
    const network = window.fetch.bind(window);
    const recorded = network('answers.json').then((response) => response.json());
    const NO_CHANGE = 'The preview does not save changes. The app does this when you run it on your computer.';
    const has = (text, search) => (text ?? '').toLowerCase().includes(search.trim().toLowerCase());

    const special = {
        summary: (data) => ({ ...data['summary []'], lastScan: new Date().toISOString() }),
        listAccounts: (data, [filters]) => {
            const all = data[`accounts ${JSON.stringify([filters.ownerId ?? '', filters.creatorId ?? '', filters.source ?? '', filters.createdDays ?? null, filters.order ?? 'worst'])}`];
            const rows = all.rows.filter((row) => (!filters.grade || filters.grade.split(',').includes(row.grade)) && (!filters.inactiveOwner || !row.ownerIsActive)
                && (!filters.from || (row.created >= filters.from && row.created <= filters.to))
                && (has(row.name, filters.search) || has(row.website, filters.search)));
            return { total: rows.length, rows };
        },
        listPairs: (data, [filters]) => {
            if (filters.exactOnly) {
                return data[`listPairs ${JSON.stringify([filters])}`];
            }
            const all = data[`listPairs ${JSON.stringify([{ ...filters, search: '', page: 0 }])}`];
            const rows = all.rows.filter((pair) => has(JSON.stringify(pair), filters.search));
            return { ...all, total: rows.length, rows };
        },
        findRecords: (data, [objectName, search]) => (search.trim().length < 2 ? [] : data[`records ${objectName}`]
            .filter((record) => has(record.name, search)).map((record) => ({ id: record.id, name: record.name, detail: '' }))),
        openRecords: (data, [objectName, ids]) => ({ fields: data[`fields ${objectName}`], records: ids.map((id) => data[`records ${objectName}`].find((record) => record.id === id)) }),
        countLinks: (data, [, ids]) => {
            const found = new Map();
            ids.forEach((id, i) => data.links[id].forEach((link) => {
                const key = `${link.objectName}.${link.fieldName}`;
                const total = found.get(key) ?? { ...link, counts: ids.map(() => 0) };
                total.counts[i] = link.counts[0];
                found.set(key, total);
            }));
            return [...found.values()];
        },
        planResearch: (data, [ids]) => {
            const plans = ids.map((id) => data.plans[id]);
            return {
                ...plans[0], accountIds: plans.flatMap((plan) => plan.accountIds), notes: plans.flatMap((plan) => plan.notes),
                estimate: plans.reduce((sum, plan) => sum + plan.estimate, 0)
            };
        },
        checkClaudeKey: () => null
    };

    window.fetch = async (address, options) => {
        const name = /^\/api\/(\w+)$/.exec(String(address))?.[1];
        if (!name) {
            return network(address, options);
        }
        const values = JSON.parse(options.body);
        const data = await recorded;
        if (name === 'checkRows') {
            return new Response(JSON.stringify({ error: 'The preview cannot compare new records. The app does this when you run it on your computer.' }), { status: 400 });
        }
        const answer = special[name] ? special[name](data, values) : data[`${name} ${JSON.stringify(values)}`];
        return answer === undefined
            ? new Response(JSON.stringify({ error: NO_CHANGE }), { status: 400 })
            : new Response(JSON.stringify(answer));
    };
}
