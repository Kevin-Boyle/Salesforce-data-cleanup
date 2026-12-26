/**
 * Sample data for the preview. All companies and people here are invented.
 * It copies what Apex does only as far as the pages need.
 */
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const users = [
    ['005A', 'Robin Vale', true],
    ['005B', 'Sam Okoro', true],
    ['005C', 'Lee Marsh', false],
    ['005D', 'Jo Castell', true]
].map(([id, name, active]) => ({ id, name, active }));
const user = (id) => users.find((item) => item.id === id);

const field = (name, label, type, more = {}) => ({
    name, label, type, canEdit: true, isRequired: false, maxLength: 0, choices: null, lookupObject: null, ...more
});
const choices = (...values) => values.map((value) => ({ label: value, value }));
const accountFields = [
    field('Name', 'Account Name', 'STRING', { maxLength: 255, isRequired: true }),
    field('Website', 'Website', 'URL', { maxLength: 255 }),
    field('Phone', 'Phone', 'PHONE', { maxLength: 40 }),
    field('Industry', 'Industry', 'PICKLIST', { maxLength: 255, choices: choices('Energy', 'Manufacturing', 'Retail', 'Technology', 'Transportation') }),
    field('Type', 'Type', 'PICKLIST', { maxLength: 255, choices: choices('Customer', 'Partner', 'Prospect') }),
    field('NumberOfEmployees', 'Employees', 'INTEGER'),
    field('AnnualRevenue', 'Annual Revenue', 'CURRENCY'),
    field('BillingStreet', 'Billing Street', 'TEXTAREA', { maxLength: 255 }),
    field('BillingCity', 'Billing City', 'STRING', { maxLength: 40 }),
    field('BillingState', 'Billing State', 'STRING', { maxLength: 80 }),
    field('BillingCountry', 'Billing Country', 'STRING', { maxLength: 80 }),
    field('Description', 'Description', 'TEXTAREA', { maxLength: 32000 }),
    field('ParentId', 'Parent Account', 'REFERENCE', { maxLength: 18, lookupObject: 'Account' }),
    field('OwnerId', 'Owner', 'REFERENCE', { maxLength: 18, lookupObject: 'User', isRequired: true }),
    field('Renewal_Date__c', 'Renewal Date', 'DATE'),
    field('CreatedById', 'Created By', 'REFERENCE', { canEdit: false, lookupObject: 'User' }),
    field('CreatedDate', 'Created Date', 'DATETIME', { canEdit: false }),
    field('Id', 'Account ID', 'ID', { canEdit: false })
];
const contactFields = [
    field('FirstName', 'First Name', 'STRING', { maxLength: 40 }),
    field('LastName', 'Last Name', 'STRING', { maxLength: 80, isRequired: true }),
    field('Email', 'Email', 'EMAIL', { maxLength: 80 }),
    field('Phone', 'Phone', 'PHONE', { maxLength: 40 }),
    field('Title', 'Title', 'STRING', { maxLength: 128 }),
    field('AccountId', 'Account', 'REFERENCE', { maxLength: 18, lookupObject: 'Account' }),
    field('HasOptedOutOfEmail', 'Email Opt Out', 'BOOLEAN'),
    field('OwnerId', 'Owner', 'REFERENCE', { maxLength: 18, lookupObject: 'User', isRequired: true }),
    field('CreatedDate', 'Created Date', 'DATETIME', { canEdit: false })
];

let accounts = {};
let contacts = {};
const linked = {};
let log = [];
let nextLog = 1;
let scanUntil = 0;
let run = null;
let research = [];
let settings = {
    changesEnabled: true, accountLinkedInField: null, contactLinkedInField: null, alternateEmailField: null,
    activeDays: 180, researchEnabled: true, researchLimit: 5, scanHour: 2
};

function account(id, Name, Website, grade, score, missing, owner, creator, days, counts, more = {}) {
    accounts[id] = {
        id, grade, score, missing, days,
        values: { Id: id, Name, Website, OwnerId: owner, CreatedById: creator, CreatedDate: ago(days), ...more }
    };
    linked[id] = {};
    [['Contact', 'AccountId'], ['Opportunity', 'AccountId'], ['Case', 'AccountId'], ['Site_Visit__c', 'Client__c']].forEach(([object, name], i) => {
        const labels = { Contact: 'Contact', Opportunity: 'Opportunity', Case: 'Case', Site_Visit__c: 'Site visit' };
        linked[id][`${object}.${name}`] = Array.from({ length: counts[i] || 0 }, (_, n) => ({
            id: `${object.slice(0, 3)}${id}${n}`, name: `${labels[object]} ${n + 1} of ${Name}`
        }));
    });
}
const home = (BillingStreet, BillingCity, BillingState, BillingCountry) => ({ BillingStreet, BillingCity, BillingState, BillingCountry });
account('001A', 'Northwind Turbines, Inc.', 'www.northwindturbines.example', 'B', 78, 'LinkedIn page', '005A', '005A', 720, [14, 5, 3, 2], { Industry: 'Energy', Type: 'Customer', NumberOfEmployees: '420', Phone: '+1 303 555 0142', ...home('12 Mill Road', 'Denver', 'Colorado', 'United States'), Description: 'Makes small wind turbines for farms.', Renewal_Date__c: '2027-03-31' });
account('001B', 'Northwind Turbines', 'northwindturbines.example', 'D', 41, 'Industry, Employees, Description', '005C', '005C', 24, [3, 1, 0, 0], { Type: 'Prospect', AnnualRevenue: '58000000', ...home(null, 'Denver', 'CO', 'USA') });
account('001C', 'Harbor & Pine Logistics', 'harborpine.example', 'A', 91, '', '005B', '005A', 1100, [22, 9, 11, 0], { Industry: 'Transportation', Type: 'Customer', NumberOfEmployees: '1300', ...home('4 Quay Street', 'Leith', null, 'United Kingdom') });
account('001D', 'Harbor and Pine Logistics GmbH', 'harborpine.example/de', 'C', 63, 'Employees, Phone', '005B', '005D', 88, [6, 2, 0, 1], { Industry: 'Transportation', Type: 'Customer', ...home('Hafenweg 9', 'Hamburg', null, 'Germany') });
account('001E', 'Quillfeather Labs', 'quillfeather.example', 'C', 58, 'Employees, Billing address', '005D', '005D', 210, [4, 0, 0, 0], { Industry: 'Technology', Type: 'Prospect' });
account('001F', 'Quill Feather Labs LLC', null, 'F', 19, 'Website, Industry, Employees, Description', '005C', '005C', 5, [0, 0, 0, 0], {});
account('001G', 'asdf test', null, 'F', 4, 'Website, Industry, Employees, Billing address, Description', '005C', '005C', 3, [0, 0, 0, 0], {});
account('001H', 'Meridian Oat Company', 'meridianoat.example', 'B', 74, 'LinkedIn page', '005A', '005B', 16, [7, 2, 1, 0], { Industry: 'Retail', Type: 'Customer', NumberOfEmployees: '95' });
account('001J', 'Saltmarsh Robotics', 'saltmarsh.example', 'D', 44, 'Industry, Employees', '005C', '005C', 12, [1, 0, 0, 0], { Type: 'Prospect' });

function contact(id, FirstName, LastName, Email, AccountId, Title, owner, days, more = {}) {
    contacts[id] = { id, days, values: { FirstName, LastName, Email, AccountId, Title, OwnerId: owner, CreatedDate: ago(days), HasOptedOutOfEmail: 'false', ...more } };
    linked[id] = { 'Task.WhoId': [{ id: `T${id}`, name: 'Call about the renewal' }], 'Event.WhoId': [] };
}
contact('003A', 'Katherine', 'Ruiz', 'kruiz@northwindturbines.example', '001A', 'Head of Operations', '005A', 400, { Phone: '+1 303 555 0177' });
contact('003B', 'Kate', 'Ruiz', 'kruiz@northwindturbines.example', '001B', null, '005C', 20, { HasOptedOutOfEmail: 'true' });
contact('003C', 'Amir', 'Dahl', 'amir.dahl@harborpine.example', '001C', 'Fleet Manager', '005B', 600);
contact('003D', 'Amir', 'Dahl', null, '001C', 'Fleet Manager', '005D', 45);

let pairs = [
    ['p1', 'Account', '001A', '001B', 95, 'Likely', ['Same website domain: northwindturbines.example', 'Same name without the legal ending', 'Same city'], false],
    ['p2', 'Account', '001C', '001D', 72, 'Possible', ['Same website domain: harborpine.example', 'Very similar names', 'Different countries'], true],
    ['p3', 'Account', '001E', '001F', 64, 'Possible', ['Same name without spaces and the legal ending'], false],
    ['p4', 'Contact', '003A', '003B', 98, 'Likely', ['Same email: kruiz@northwindturbines.example', 'Kate is a short form of Katherine'], false],
    ['p5', 'Contact', '003C', '003D', 80, 'Likely', ['Same name and account', 'Same title'], false]
].map(([id, object, first, second, score, strength, reasons, isFamily]) => ({ id, object, first, second, score, strength, reasons, isFamily, status: 'Open' }));

const wait = (value) => new Promise((resolve) => { setTimeout(() => resolve(JSON.parse(JSON.stringify(value === undefined ? null : value))), 120); });
const fail = (message) => Promise.reject(Object.assign(new Error(message), { body: { message } }));
const tableOf = (object) => (object === 'Account' ? accounts : contacts);
const nameOf = (id) => {
    if (user(id)) return user(id).name;
    if (accounts[id]) return accounts[id].values.Name;
    const person = contacts[id];
    return person ? `${person.values.FirstName} ${person.values.LastName}` : id;
};
const linkCount = (id) => Object.values(linked[id]).reduce((sum, list) => sum + list.length, 0);

export function recordsOf(object) {
    if (object === 'User') return users.map((item) => ({ value: item.id, label: item.name }));
    return Object.keys(tableOf(object)).map((id) => ({ value: id, label: nameOf(id) }));
}
function addLog(Action__c, Object_Type__c, Summary__c, undo) {
    log = [{ Id: `log${nextLog}`, Action__c, Status__c: 'Completed', Object_Type__c, Summary__c, CreatedDate: new Date().toISOString(), CreatedBy: { Name: 'You' }, undo }, ...log];
    nextLog += 1;
    return log[0].Id;
}
function side(object, id) {
    const record = tableOf(object)[id];
    const parent = object === 'Account' ? record.values.ParentId : record.values.AccountId;
    return {
        id, name: nameOf(id), detail: object === 'Account' ? record.values.Website : record.values.Email,
        owner: nameOf(record.values.OwnerId), creator: nameOf(record.values.CreatedById || record.values.OwnerId), created: record.values.CreatedDate,
        grade: record.grade, linkedCount: ['Contact.AccountId', 'Opportunity.AccountId'].reduce((sum, key) => sum + (linked[id][key] || []).length, 0), parentId: parent, parentName: parent ? nameOf(parent) : null
    };
}

const RESEARCH_FIELDS = ['Website', 'Industry', 'Description', 'NumberOfEmployees', 'BillingCity', 'BillingCountry'];
const emptyFields = (id) => RESEARCH_FIELDS.filter((name) => !accounts[id].values[name]);
/** Invented results. The real app gets them from Claude, with a source for each value. */
const findings = {
    '001B': [['Industry', 'Energy', 'Energy', 'we design small wind turbines for farms', '/about', true], ['NumberOfEmployees', '201-500', null, 'a team of 201-500 people', 'https://directory.example/northwind', false], ['Description', 'Designs and sells small wind turbines for farms.', 'Designs and sells small wind turbines for farms.', 'we design small wind turbines for farms and rural businesses', '/about', true]],
    '001E': [['NumberOfEmployees', '38', '38', 'Our 38 people work from one office in Lyon', '/team', true], ['BillingCity', 'Lyon', 'Lyon', 'Our 38 people work from one office in Lyon', '/team', true], ['Description', 'Makes software that checks scientific figures.', 'Makes software that checks scientific figures.', 'software that checks the figures in scientific papers', '', true]],
    '001J': [['Industry', 'Manufacturing', 'Manufacturing', 'Saltmarsh builds robots that inspect sea walls', '', true], ['NumberOfEmployees', '64', '64', 'Saltmarsh now employs 64 people', '/news/new-office', true], ['BillingCity', 'Galway', 'Galway', 'Visit us in Galway, Ireland', '/contact', true], ['BillingCountry', 'Ireland', 'Ireland', 'Visit us in Galway, Ireland', '/contact', true]]
};
function finishRun() {
    run.status = 'Completed';
    run.completed = run.accounts;
    run.cost = 0.014 * run.accounts;
    run.ids.forEach((id) => {
        const site = `https://${(accounts[id].values.Website || '').replace(/^www\./, '')}`;
        const values = (findings[id] || []).filter(([name]) => !accounts[id].values[name]).map(([name, found, value, quote, page, quoteChecked]) => ({
            id: `${id}-${name}`, fieldName: name, found, value, quote, quoteChecked, foundOn: new Date().toISOString(), sourceUrl: page.startsWith('http') ? page : site + page
        }));
        if (values.length) {
            research = [...research.filter((item) => item.accountId !== id), { id: `r-${id}`, accountId: id, values }];
        } else {
            run.notes.push(`${nameOf(id)}: Research found no value with a source.`);
        }
    });
}

export const api = {
    planResearch({ accountIds }) {
        if (!settings.researchEnabled) return fail('Research is turned off. An administrator can turn it on in Setup.');
        const notes = [];
        const ids = accountIds.filter((id) => {
            const isDuplicate = pairs.some((pair) => pair.status === 'Open' && pair.strength === 'Likely' && [pair.first, pair.second].includes(id));
            if (isDuplicate) notes.push(`${nameOf(id)} has a likely duplicate. Merge it first.`);
            else if (!emptyFields(id).length) notes.push(`${nameOf(id)} has no empty fields for research to fill.`);
            else return true;
            return false;
        });
        return wait({ accountIds: ids, notes, estimate: ids.length * 0.02, highestLimit: settings.researchLimit });
    },
    startResearch({ accountIds, spendingLimit }) {
        run = { id: 'run1', status: 'Running', message: null, accounts: accountIds.length, completed: 0, cost: 0, spendingLimit, started: new Date().toISOString(), notes: [], ids: accountIds };
        setTimeout(() => { if (run.status === 'Running') finishRun(); }, 3000);
        return wait(run.id);
    },
    stopResearch() { Object.assign(run, { status: 'Stopped', message: 'A person stopped this run.' }); return wait(); },
    getLatestRun: () => wait(run),
    getResearch() {
        return wait({ total: research.length, accounts: research.map((item) => ({
            ...item, name: nameOf(item.accountId), values: item.values.map((value) => {
                const info = accountFields.find((entry) => entry.name === value.fieldName);
                return { ...value, label: info.label, type: info.type, choices: info.choices, current: accounts[item.accountId].values[value.fieldName] || null };
            })
        })) });
    },
    approveValues({ researchId, decisions }) {
        const before = JSON.stringify({ accounts, contacts, linked, pairs });
        const item = research.find((entry) => entry.id === researchId);
        const names = decisions.map(({ valueId, value }) => {
            const { fieldName } = item.values.find((entry) => entry.id === valueId);
            accounts[item.accountId].values[fieldName] = value;
            return accountFields.find((entry) => entry.name === fieldName).label;
        });
        addLog('Update', 'Account', `Save researched values on ${nameOf(item.accountId)}: ${names.join(', ')}`, before);
        return api.rejectValues({ researchId, valueIds: decisions.map((entry) => entry.valueId) });
    },
    rejectValues({ researchId, valueIds }) {
        const item = research.find((entry) => entry.id === researchId);
        item.values = item.values.filter((value) => !valueIds.includes(value.id));
        research = research.filter((entry) => entry.values.length);
        return wait();
    },
    getSetup() {
        const list = (...names) => names.map(([value, label]) => ({ value, label: `${label} (${value})` }));
        return wait({
            settings, timeZone: 'GMT', suggestions: { accountLinkedInField: 'LinkedIn_Page__c', alternateEmailField: 'Personal_Email__c' },
            accountTextFields: list(['LinkedIn_Page__c', 'LinkedIn Page'], ['Region_Notes__c', 'Region Notes']),
            contactTextFields: list(['Nickname__c', 'Nickname']), contactEmailFields: list(['Personal_Email__c', 'Personal Email'])
        });
    },
    saveSetup(input) { settings = { ...input.settings }; return wait(); },
    checkResearchKey: () => wait('This preview does not connect to Claude.'),
    getSummary() {
        const list = Object.values(accounts);
        const grades = {};
        list.forEach((item) => { grades[item.grade] = (grades[item.grade] || 0) + 1; });
        const likely = (object) => pairs.filter((pair) => pair.object === object && pair.status === 'Open' && pair.strength === 'Likely').length;
        return wait({
            canReview: true, canAdminister: true, changesEnabled: settings.changesEnabled, scanIsRunning: Date.now() < scanUntil, lastScan: ago(0.3),
            likelyAccounts: likely('Account'), likelyContacts: likely('Contact'),
            newAccounts7: list.filter((item) => item.days <= 7).length, newAccounts30: list.filter((item) => item.days <= 30).length, grades
        });
    },
    startScan() { scanUntil = Date.now() + 5000; return wait(); },
    getPairs({ objectType, status, pageNumber }) {
        if (pageNumber > 0) return wait([]);
        return wait(pairs.filter((pair) => pair.object === objectType && pair.status === status).map((pair) => {
            const first = side(objectType, pair.first);
            const second = side(objectType, pair.second);
            const useFirst = first.linkedCount >= second.linkedCount;
            return { ...pair, first, second, suggestedId: useFirst ? first.id : second.id, suggestedReason: 'It has more linked records' };
        }));
    },
    decide({ pairId, status }) { pairs.find((pair) => pair.id === pairId).status = status; return wait(); },
    nest({ childId, parentId }) {
        accounts[childId].values.ParentId = parentId;
        pairs.filter((pair) => [pair.first, pair.second].includes(childId) && [pair.first, pair.second].includes(parentId)).forEach((pair) => { pair.status = 'Nested'; });
        addLog('Nest', 'Account', `Put ${nameOf(childId)} under ${nameOf(parentId)}`);
        return wait();
    },
    getFields: ({ objectName }) => wait(objectName === 'Account' ? accountFields : contactFields),
    getRecords({ objectName, ids }) {
        return wait(ids.map((id) => {
            const { values } = tableOf(objectName)[id];
            const names = {};
            Object.keys(values).forEach((name) => { if (/Id$/.test(name) && name !== 'Id' && values[name]) names[name] = nameOf(values[name]); });
            return { id, name: nameOf(id), version: '1', values, names };
        }));
    },
    getRelations({ objectName, ids }) {
        const labels = { 'Contact.AccountId': 'Contacts (Account)', 'Opportunity.AccountId': 'Opportunities (Account)', 'Case.AccountId': 'Cases (Account)', 'Site_Visit__c.Client__c': 'Site Visits (Client), a custom object', 'Task.WhoId': 'Tasks (Name)', 'Event.WhoId': 'Events (Name)' };
        const keys = Object.keys(linked[ids[0]]).filter((key) => ids.some((id) => linked[id][key].length));
        return wait({ nextStart: null, relations: keys.map((key) => ({ objectName: key.split('.')[0], fieldName: key.split('.')[1], label: labels[key], counts: ids.map((id) => linked[id][key].length), canRedirect: true, parent: objectName })) });
    },
    getLinkedRecords: ({ recordId, childObject, childField }) => wait(linked[recordId][`${childObject}.${childField}`]),
    prepareMerge({ requestText }) { api.request = JSON.parse(requestText); return wait('prepared'); },
    commitMerge() {
        const { objectName, masterId, removeIds, values, redirects } = api.request;
        const before = JSON.stringify({ accounts, contacts, linked, pairs });
        const table = tableOf(objectName);
        const names = removeIds.map(nameOf).join(', ');
        Object.assign(table[masterId].values, values);
        removeIds.forEach((id) => {
            Object.keys(linked[id]).forEach((key) => linked[id][key].forEach((item) => {
                const redirect = redirects.find((entry) => entry.recordId === item.id);
                linked[redirect ? redirect.newParentId : masterId][key].push(item);
            }));
            Object.values(contacts).forEach((person) => { if (person.values.AccountId === id) person.values.AccountId = masterId; });
            delete table[id];
            delete linked[id];
        });
        pairs = pairs.filter((pair) => !removeIds.includes(pair.first) && !removeIds.includes(pair.second));
        const logId = addLog('Merge', objectName, `Merge ${names} into ${nameOf(masterId)}`, before);
        return wait({ success: true, message: 'The records are merged.', logId });
    },
    restoreMerge({ logId }) {
        const entry = log.find((item) => item.Id === logId);
        if (entry !== log.find((item) => item.undo && item.Status__c === 'Completed')) return fail('In this preview you can restore only the latest change. The real app does not have this limit.');
        const saved = JSON.parse(entry.undo);
        accounts = saved.accounts;
        contacts = saved.contacts;
        pairs = saved.pairs;
        Object.keys(linked).forEach((key) => delete linked[key]);
        Object.assign(linked, saved.linked);
        entry.Status__c = 'Restored';
        addLog('Restore', entry.Object_Type__c, `Restore: ${entry.Summary__c}`);
        return wait({ success: true, movedBack: 1, notes: [] });
    },
    getLog: () => wait(log),
    getAccounts({ filters }) {
        const text = (filters.search || '').toLowerCase();
        const list = Object.values(accounts).filter((item) =>
            (!filters.grade || item.grade === filters.grade) &&
            (!text || `${item.values.Name} ${item.values.Website || ''}`.toLowerCase().includes(text)) &&
            (!filters.createdDays || item.days <= filters.createdDays) &&
            (!filters.creatorId || item.values.CreatedById === filters.creatorId) &&
            (!filters.inactiveOwner || !user(item.values.OwnerId).active));
        const orders = { worst: (a, b) => a.score - b.score, best: (a, b) => b.score - a.score, newest: (a, b) => a.days - b.days, name: (a, b) => a.values.Name.localeCompare(b.values.Name) };
        list.sort(orders[filters.sortBy] || orders.worst);
        return wait({ total: list.length, rows: list.map((item) => ({
            id: item.id, name: item.values.Name, website: item.values.Website, grade: item.grade, score: item.score, missing: item.missing,
            owner: nameOf(item.values.OwnerId), ownerIsActive: user(item.values.OwnerId).active, creator: nameOf(item.values.CreatedById), created: item.values.CreatedDate,
            contacts: linked[item.id]['Contact.AccountId'].length, opportunities: linked[item.id]['Opportunity.AccountId'].length
        })) });
    },
    getPeople({ days }) {
        return wait(users.map((person) => {
            const made = Object.values(accounts).filter((item) => item.values.CreatedById === person.id && item.days <= days);
            return { id: person.id, name: person.name, created: made.length, createdPoor: made.filter((item) => 'DF'.includes(item.grade)).length,
                averageScore: made.length ? Math.round(made.reduce((sum, item) => sum + item.score, 0) / made.length) : null, cleaned: 0 };
        }).filter((person) => person.created));
    },
    reassign({ accountIds, ownerId }) {
        accountIds.forEach((id) => { accounts[id].values.OwnerId = ownerId; });
        addLog('Reassign', 'Account', `Change the owner of ${accountIds.length} account(s) to ${nameOf(ownerId)}`);
        return wait({ changed: accountIds.length, notes: [] });
    },
    removeAccounts({ accountIds }) {
        const before = JSON.stringify({ accounts, contacts, linked, pairs });
        const free = accountIds.filter((id) => linkCount(id) === 0);
        const notes = accountIds.filter((id) => !free.includes(id)).map((id) => `${nameOf(id)} has linked records, so the app did not delete it.`);
        if (free.length) {
            addLog('Delete', 'Account', `Delete ${free.map(nameOf).join(', ')}`, before);
            pairs = pairs.filter((pair) => !free.includes(pair.first) && !free.includes(pair.second));
            free.forEach((id) => { delete accounts[id]; delete linked[id]; });
        }
        return wait({ changed: free.length, notes });
    }
};
