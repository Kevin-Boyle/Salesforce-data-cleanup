/** Sample data for the simulated org. All companies and people here are invented. */
import { field, lookup, locked, picklist, SimulatedOrg, type Row } from './org.ts';

const address = (name: string) => [
    field(`${name}Street`, `${name} Street`.trim(), 'textarea'),
    field(`${name}City`, `${name} City`.trim(), 'string', { length: 40 }),
    field(`${name}State`, `${name} State/Province`.trim(), 'string', { length: 80 }),
    field(`${name}PostalCode`, `${name} Zip/Postal Code`.trim(), 'string', { length: 20 }),
    field(`${name}Country`, `${name} Country`.trim(), 'string', { length: 80 }),
    field(`${name}Address`, `${name} Address`.trim(), 'address', locked)
];
const owner = lookup('OwnerId', 'Owner ID', 'User', { nillable: false });

/** Makes an org that has the objects but no accounts. The user IDs are in the order: Robin, Sam, Lee, Jo. */
export function emptyOrg(name = 'Sample company'): { org: SimulatedOrg; users: string[] } {
    const org = new SimulatedOrg(name);
    org.addObject('User', 'User', 'Users', '005', [
        field('Name', 'Full Name', 'string', { ...locked, nameField: true }), field('IsActive', 'Active', 'boolean')
    ]);
    org.addObject('Organization', 'Organization', 'Organizations', '00D', [
        field('Name', 'Name', 'string', { nameField: true }), field('IsSandbox', 'Is Sandbox', 'boolean', locked)
    ]);
    org.addObject('Account', 'Account', 'Accounts', '001', [
        field('Name', 'Account Name', 'string', { nameField: true, nillable: false }),
        field('Website', 'Website', 'url'), field('Phone', 'Account Phone', 'phone'),
        picklist('Industry', 'Industry', 'Energy', 'Manufacturing', 'Retail', 'Technology', 'Transportation'),
        picklist('Type', 'Account Type', 'Customer', 'Partner', 'Prospect'),
        field('NumberOfEmployees', 'Employees', 'int'), field('AnnualRevenue', 'Annual Revenue', 'currency'),
        ...address('Billing'), field('Description', 'Account Description', 'textarea', { length: 32_000 }),
        lookup('ParentId', 'Parent Account ID', 'Account'), owner,
        field('LastActivityDate', 'Last Activity', 'date', locked), picklist('AccountSource', 'Account Source', 'Web', 'Trade Show', 'Purchased List', 'Partner Referral'),
        lookup('MasterRecordId', 'Master Record ID', 'Account', locked),
        field('LinkedIn_Page__c', 'LinkedIn Page', 'url'), field('Region_Notes__c', 'Region Notes', 'string'),
        field('Renewal_Date__c', 'Renewal Date', 'date')
    ]);
    org.addObject('Contact', 'Contact', 'Contacts', '003', [
        field('Name', 'Full Name', 'string', { ...locked, nameField: true }), field('FirstName', 'First Name', 'string', { length: 40 }),
        field('LastName', 'Last Name', 'string', { length: 80, nillable: false }), lookup('AccountId', 'Account ID', 'Account'),
        field('Email', 'Email', 'email'), field('Phone', 'Business Phone', 'phone'), field('MobilePhone', 'Mobile Phone', 'phone'),
        field('Title', 'Title', 'string', { length: 128 }), lookup('ReportsToId', 'Reports To ID', 'Contact'), owner,
        field('HasOptedOutOfEmail', 'Email Opt Out', 'boolean'), lookup('MasterRecordId', 'Master Record ID', 'Contact', locked),
        field('Personal_Email__c', 'Personal Email', 'email')
    ]);
    org.addObject('Lead', 'Lead', 'Leads', '00Q', [
        field('Name', 'Full Name', 'string', { ...locked, nameField: true }), field('FirstName', 'First Name', 'string', { length: 40 }),
        field('LastName', 'Last Name', 'string', { length: 80, nillable: false }), field('Company', 'Company', 'string', { nillable: false }),
        field('Email', 'Email', 'email'), field('Phone', 'Phone', 'phone'), field('Title', 'Title', 'string', { length: 128 }), field('Website', 'Website', 'url'),
        ...address(''), picklist('LeadSource', 'Lead Source', 'Web', 'Trade Show', 'Purchased List', 'Partner Referral'),
        picklist('Status', 'Lead Status', 'Open', 'Working', 'Closed'), owner, field('HasOptedOutOfEmail', 'Email Opt Out', 'boolean'),
        field('IsConverted', 'Converted', 'boolean', locked), lookup('MasterRecordId', 'Master Record ID', 'Lead', locked)
    ]);
    org.addObject('Opportunity', 'Opportunity', 'Opportunities', '006', [
        field('Name', 'Name', 'string', { nameField: true, nillable: false }), lookup('AccountId', 'Account ID', 'Account'),
        field('IsClosed', 'Closed', 'boolean', locked), owner
    ]);
    org.addObject('Case', 'Case', 'Cases', '500', [
        field('CaseNumber', 'Case Number', 'string', { ...locked, nameField: true }), lookup('AccountId', 'Account ID', 'Account'),
        lookup('ContactId', 'Contact ID', 'Contact')
    ]);
    org.addObject('Task', 'Task', 'Tasks', '00T', [
        field('Subject', 'Subject', 'string', { nameField: true }),
        field('WhoId', 'Name ID', 'reference', { referenceTo: ['Contact', 'Lead'] }), field('WhatId', 'Related To ID', 'reference', { referenceTo: ['Account', 'Opportunity'] }),
        lookup('AccountId', 'Account ID', 'Account', locked)
    ]);
    org.addObject('AccountContactRelation', 'Account Contact Relationship', 'Account Contact Relationships', '07k', [
        lookup('AccountId', 'Account ID', 'Account', { updateable: false, nillable: false }),
        lookup('ContactId', 'Contact ID', 'Contact', { updateable: false, nillable: false }),
        field('IsDirect', 'Direct', 'boolean', locked), field('Roles', 'Roles', 'multipicklist')
    ]);
    org.addObject('ContentDocumentLink', 'File Link', 'File Links', '06A', [
        field('LinkedEntityId', 'Linked Entity ID', 'reference', { referenceTo: ['Account', 'Contact'], updateable: false })
    ], 'noGroups');
    org.addObject('Site_Visit__c', 'Site Visit', 'Site Visits', 'a01', [
        field('Name', 'Site Visit Name', 'string', { nameField: true }), lookup('Client__c', 'Client', 'Account')
    ]);
    org.addObject('AccountHistory', 'Account History', 'Account History', '017', [lookup('AccountId', 'Account ID', 'Account', locked)]);

    const users = [['Robin Vale', true], ['Sam Okoro', true], ['Lee Marsh', false], ['Jo Castell', true]].map(([Name, IsActive]) =>
        org.add('User', { Name: Name!, IsActive: IsActive! }));
    org.userId = users[0]!;
    org.add('Organization', { Name: name, IsSandbox: true });
    return { org, users };
}

interface Linked {
    contacts?: number;
    opportunities?: number;
    cases?: number;
    visits?: number;
}

/** Makes the org for the demonstration. */
export function sampleOrg(): SimulatedOrg {
    const { org, users } = emptyOrg();
    const [robin, sam, lee, jo] = users as [string, string, string, string];
    const today = new Date().toISOString().slice(0, 10);
    const place = (BillingStreet: string | null, BillingCity: string, BillingState: string | null, BillingCountry: string): Row =>
        ({ BillingStreet, BillingCity, BillingState, BillingCountry });

    function account(Name: string, Website: string | null, OwnerId: string, CreatedById: string, age: number, linked: Linked = {}, more: Row = {}): string {
        const id = org.add('Account', { Name, Website, OwnerId, CreatedById, ...more }, age);
        const domain = (Website ?? '').replace(/^www\./, '').split('/')[0];
        const names = [['Ada', 'Brook'], ['Luis', 'Carver'], ['Mina', 'Dell'], ['Theo', 'Eaton'], ['Priya', 'Frost'], ['Owen', 'Gale'], ['Zara', 'Holt'], ['Ivan', 'Ives']];
        for (let i = 0; i < (linked.contacts ?? 0); i++) {
            const [FirstName, LastName] = names[i % names.length]!;
            org.add('Contact', { FirstName: FirstName!, LastName: LastName!, AccountId: id, OwnerId, CreatedById, Email: domain ? `${FirstName!.toLowerCase()}.${LastName!.toLowerCase()}@${domain}` : null }, age);
        }
        for (let i = 0; i < (linked.opportunities ?? 0); i++) {
            org.add('Opportunity', { Name: `${Name} order ${i + 1}`, AccountId: id, OwnerId, IsClosed: i > 0 }, age);
        }
        for (let i = 0; i < (linked.cases ?? 0); i++) {
            org.add('Case', { CaseNumber: String(1000 + org.table('Case').rows.size), AccountId: id }, age);
        }
        for (let i = 0; i < (linked.visits ?? 0); i++) {
            org.add('Site_Visit__c', { Name: `Visit ${i + 1} to ${Name}`, Client__c: id }, age);
        }
        return id;
    }

    const wind = account('Northwind Turbines, Inc.', 'www.northwindturbines.example', robin, robin, 720, { contacts: 5, opportunities: 3, cases: 2, visits: 2 }, { Industry: 'Energy', Type: 'Customer', NumberOfEmployees: 420, Phone: '+1 303 555 0142', ...place('12 Mill Road', 'Denver', 'Colorado', 'United States'), Description: 'Makes small wind turbines for farms.', Renewal_Date__c: '2027-03-31', LastActivityDate: today, Region_Notes__c: 'Mountain' });
    const wind2 = account('Northwind Turbines', 'northwindturbines.example', lee, lee, 24, { contacts: 0, opportunities: 1 }, { Type: 'Prospect', AnnualRevenue: 58_000_000, Phone: '303-555-0142', ...place(null, 'Denver', 'CO', 'USA'), LinkedIn_Page__c: 'https://www.linkedin.com/company/northwind-turbines-example' });
    const harbor = account('Harbor & Pine Logistics', 'harborpine.example', sam, robin, 1100, { contacts: 8, opportunities: 4, cases: 3 }, { Industry: 'Transportation', Type: 'Customer', NumberOfEmployees: 1300, ...place('4 Quay Street', 'Leith', null, 'United Kingdom'), Description: 'Moves timber by sea and road.', LastActivityDate: today, LinkedIn_Page__c: 'https://www.linkedin.com/company/harbor-pine-example' });
    account('Harbor & Pine Logistics Hamburg GmbH', 'de.harborpine.example', sam, jo, 88, { opportunities: 2, visits: 1 }, { Industry: 'Transportation', Type: 'Customer', ...place('Hafenweg 9', 'Hamburg', null, 'Germany') });
    account('Quillfeather Labs', 'quillfeather.example', jo, jo, 210, { contacts: 3 }, { Industry: 'Technology', Type: 'Prospect' });
    account('Quill Feather Labs LLC', null, lee, lee, 5);
    account('asdf test', null, lee, lee, 3);
    account('TBD', 'n/a', lee, lee, 2);
    account('Meridian Oat Company', 'meridianoat.example', robin, sam, 16, { contacts: 4, opportunities: 2, cases: 1 }, { Industry: 'Retail', Type: 'Customer', NumberOfEmployees: 95, ...place('1 Mill Lane', 'Bristol', null, 'United Kingdom'), LastActivityDate: today });
    account('Saltmarsh Robotics', 'saltmarsh.example', lee, lee, 12, { contacts: 1 }, { Type: 'Prospect' });
    account('Larkspur Instruments', null, jo, lee, 6, {}, { Industry: 'Manufacturing' });
    const larkspur = [...org.table('Account').rows.values()].at(-1)!.Id as string;
    ['Nora Finch', 'Eli Stone'].forEach((name) => {
        const [FirstName, LastName] = name.split(' ') as [string, string];
        org.add('Contact', { FirstName, LastName, AccountId: larkspur, OwnerId: jo, CreatedById: lee, Email: `${FirstName.toLowerCase()}@larkspurinstruments.example` }, 6);
    });

    const kate = org.add('Contact', { FirstName: 'Katherine', LastName: 'Ruiz', Email: 'kruiz@northwindturbines.example', AccountId: wind, Title: 'Head of Operations', OwnerId: robin, CreatedById: robin, Phone: '+1 303 555 0177' }, 400);
    const kate2 = org.add('Contact', { FirstName: 'Kate', LastName: 'Ruiz', Email: 'kruiz@northwindturbines.example', AccountId: wind2, OwnerId: lee, CreatedById: lee, HasOptedOutOfEmail: true }, 20);
    org.add('Contact', { FirstName: 'Amir', LastName: 'Dahl', Email: 'amir.dahl@harborpine.example', AccountId: harbor, Title: 'Fleet Manager', OwnerId: sam, CreatedById: sam }, 600);
    org.add('Contact', { FirstName: 'Amir', LastName: 'Dahl', AccountId: harbor, Title: 'Fleet Manager', OwnerId: jo, CreatedById: jo }, 45);
    org.add('Task', { Subject: 'Call about the renewal', WhoId: kate, WhatId: wind }, 10);
    org.add('Task', { Subject: 'Send the price list', WhoId: kate2, WhatId: wind2 }, 9);
    org.add('ContentDocumentLink', { LinkedEntityId: wind2 }, 9);
    // One contact on both accounts. Salesforce does not merge the accounts until this is removed.
    org.add('AccountContactRelation', { AccountId: wind2, ContactId: kate, IsDirect: false, Roles: 'Decision Maker' }, 30);
    return org;
}

/** Makes the org for the demonstration: the sample data, and more records for leads, imports, exact pairs and formats. */
export function demoOrg(): SimulatedOrg {
    const org = sampleOrg();
    const [robin, sam, lee, jo] = [...org.table('User').rows.keys()] as [string, string, string, string];
    const idOf = (name: string) => [...org.table('Account').rows.values()].find((row) => row.Name === name)!.Id as string;

    // Exact pairs. The second one of each has less data.
    const twins: [string, string, Row, Row][] = [
        ['Pebblecrest Dairy', 'pebblecrest.example', { Industry: 'Retail', Type: 'Customer', BillingCity: 'Madison', BillingState: 'WI', BillingCountry: 'USA', Phone: '608-555-0111' }, {}],
        ['Tannery Row Leather', 'tanneryrow.example', { Type: 'Customer', BillingCity: 'Portland', BillingState: 'Oregon', BillingCountry: 'United States', Phone: '(503) 555-0122' }, { NumberOfEmployees: 40 }],
        ['Vellum Paper Works', 'vellumpaper.example', { Industry: 'Manufacturing', NumberOfEmployees: 210, BillingCity: 'Toronto', BillingState: 'ON', BillingCountry: 'Canada', Phone: '+1 416 555 0133' }, { NumberOfEmployees: 180 }]
    ];
    for (const [name, site, first, second] of twins) {
        const old = org.add('Account', { Name: name, Website: `www.${site}`, OwnerId: sam, CreatedById: sam, ...first }, 500);
        org.add('Contact', { FirstName: 'Iris', LastName: 'Quill', Email: `iris.quill@${site}`, AccountId: old, OwnerId: sam, CreatedById: sam }, 480);
        org.add('Account', { Name: `${name}, Inc.`, Website: site, OwnerId: sam, CreatedById: lee, ...second }, 11);
    }

    // An import of a purchased list. All records have almost the same time.
    const words = ['Alder', 'Birch', 'Clover', 'Dune', 'Ember', 'Fjord', 'Glade', 'Heath', 'Inlet', 'Jasper', 'Knoll', 'Lagoon'];
    words.forEach((word, i) => org.add('Account', {
        Name: `${word} Supply`, Website: i % 3 === 0 ? `${word.toLowerCase()}supply.example` : null, OwnerId: jo, CreatedById: jo, AccountSource: 'Purchased List',
        BillingCity: 'Austin', BillingState: i % 2 ? 'TX' : 'Texas', BillingCountry: ['USA', 'U.S.', 'United States'][i % 3]!, Phone: i % 2 ? `512.555.01${i + 10}` : `(512) 555-01${i + 10}`
    }, 9));
    org.get(idOf('Meridian Oat Company'))!.AccountSource = 'Web';
    org.get(idOf('Quillfeather Labs'))!.AccountSource = 'Trade Show';

    const lead = (FirstName: string, LastName: string, Company: string, Email: string | null, age: number, more: Row = {}) =>
        org.add('Lead', { FirstName, LastName, Company, Email, OwnerId: robin, CreatedById: jo, LeadSource: 'Trade Show', Status: 'Open', ...more }, age);
    lead('Katherine', 'Ruiz', 'Northwind Turbines', 'kruiz@northwindturbines.example', 4);
    lead('Noor', 'Sato', 'Harbor & Pine Logistics', 'noor.sato@harborpine.example', 4, { Title: 'Buyer' });
    const first = lead('Milo', 'Trent', 'Copperline Audio', 'milo.trent@copperline.example', 60, { LeadSource: 'Web', Title: 'Owner', City: 'Austin', Country: 'USA' });
    lead('Milo', 'Trent', 'Copperline Audio Inc', 'milo.trent@copperline.example', 4, { Phone: '512-555-0177', HasOptedOutOfEmail: true });
    lead('Vera', 'Lindqvist', 'Birchwood Cycles', 'vera@birchwoodcycles.example', 4);
    org.add('Task', { Subject: 'Send the brochure', WhoId: first }, 3);
    return org;
}

/** Makes a large org to measure the speed. The same seed always gives the same data. */
export function largeOrg(accounts: number, contactsEach: number): SimulatedOrg {
    const { org, users } = emptyOrg('Large sample company');
    let seed = 7;
    const random = (most: number) => {
        seed = (seed * 48_271) % 2_147_483_647;
        return seed % most;
    };
    const starts = ['North', 'Silver', 'Amber', 'Cedar', 'Falcon', 'Granite', 'Harbor', 'Iron', 'Juniper', 'Kestrel', 'Lunar', 'Maple', 'Nova', 'Opal', 'Pioneer', 'Quartz', 'River', 'Summit', 'Tidal', 'Umber'];
    const middles = ['wind', 'gate', 'field', 'stone', 'brook', 'peak', 'line', 'forge', 'light', 'port', 'crest', 'wood', 'vale', 'mark', 'bridge'];
    const ends = ['Systems', 'Foods', 'Logistics', 'Labs', 'Partners', 'Energy', 'Health', 'Media', 'Robotics', 'Textiles', 'Software', 'Capital', 'Marine', 'Optics'];
    const firsts = ['Ada', 'Ben', 'Cara', 'Dev', 'Elif', 'Finn', 'Gina', 'Hugo', 'Iris', 'Jack', 'Kim', 'Leo', 'Maya', 'Nils', 'Olga', 'Paul'];
    const lasts = ['Abbot', 'Berg', 'Costa', 'Dunn', 'Esch', 'Flores', 'Grant', 'Hahn', 'Ito', 'Jansen', 'Khan', 'Lund', 'Moss', 'Nagy', 'Ortiz', 'Pike'];
    for (let i = 0; i < accounts; i++) {
        const isCopy = i > 0 && random(12) === 0;
        const n = isCopy ? random(i) : i;
        const name = `${starts[n % 20]}${middles[Math.floor(n / 20) % 15]} ${ends[Math.floor(n / 300) % 14]}${n >= 4200 ? ` ${Math.floor(n / 4200) + 1}` : ''}`;
        const domain = `${name.toLowerCase().replaceAll(' ', '')}.example`;
        const id = org.add('Account', {
            Name: isCopy ? `${name}, Inc.` : name, Website: random(5) === 0 ? null : domain, OwnerId: users[random(4)]!, CreatedById: users[random(4)]!,
            Industry: random(2) ? 'Technology' : null, NumberOfEmployees: random(3) ? random(5000) + 1 : null, BillingCity: random(2) ? 'Denver' : null, BillingCountry: 'United States'
        }, random(900));
        for (let c = 0; c < contactsEach; c++) {
            const first = firsts[random(16)]!;
            const last = lasts[random(16)]!;
            org.add('Contact', { FirstName: first, LastName: last, AccountId: id, OwnerId: users[0]!, Email: `${first}.${last}@${domain}`.toLowerCase() }, random(900));
        }
        if (random(3) === 0) {
            org.add('Opportunity', { Name: `${name} order`, AccountId: id, OwnerId: users[0]!, IsClosed: random(2) === 0 }, random(300));
        }
    }
    return org;
}
