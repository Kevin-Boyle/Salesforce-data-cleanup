/**
 * Holds the choices on the merge page. It has no link to Salesforce, so tests can run it alone.
 *
 * All values are text or null, in the same form that Apex sends them.
 */

const ADDRESS_PARTS = [
    'Street',
    'City',
    'State',
    'PostalCode',
    'Country',
    'StateCode',
    'CountryCode',
    'Latitude',
    'Longitude',
    'GeocodeAccuracy'
];
const ADDRESS_NAMES = ['Billing', 'Shipping', 'Mailing', 'Other'];

/** If one of the records has an opt-out, the surviving record must keep it. */
const OPT_OUT_FIELDS = ['HasOptedOutOfEmail', 'HasOptedOutOfFax', 'DoNotCall'];

/** These fields point to records of the same object. */
const PARENT_FIELDS = ['ParentId', 'ReportsToId'];

/** Salesforce checks that these fields agree, so they change together. */
const COMPANIONS = [
    ['State', 'StateCode'],
    ['Country', 'CountryCode'],
    ['Latitude', 'Longitude', 'GeocodeAccuracy']
];

export const TYPED = 'typed';

const isBlank = (value) => value === null || value === undefined || value === '';
const valueIn = (record, name) => (isBlank(record.values[name]) ? null : record.values[name]);

function addressOf(name) {
    const prefix = ADDRESS_NAMES.find(
        (item) => name.startsWith(item) && ADDRESS_PARTS.includes(name.slice(item.length))
    );
    return prefix || null;
}

function companionsOf(name) {
    const prefix = addressOf(name);
    if (!prefix) {
        return [];
    }
    const part = name.slice(prefix.length);
    const group = COMPANIONS.find((items) => items.includes(part)) || [];
    return group.filter((item) => item !== part).map((item) => prefix + item);
}

export function createModel(fields, records, masterId) {
    return { fields, records, masterId, choices: {} };
}

/** Changes the surviving record. Keeps each choice that the user made. */
export function setMaster(model, masterId) {
    return { ...model, masterId };
}

export function chooseRecord(model, name, recordId) {
    const choices = { ...model.choices };
    [name, ...companionsOf(name)].forEach((item) => {
        if (model.fields.some((field) => field.name === item)) {
            choices[item] = { source: recordId };
        }
    });
    return { ...model, choices };
}

export function typeValue(model, name, value) {
    const choices = { ...model.choices, [name]: { source: TYPED, value: isBlank(value) ? null : String(value) } };
    // Salesforce finds the code from the typed name, so do not send an old code.
    companionsOf(name).forEach((item) => delete choices[item]);
    return { ...model, choices };
}

export function clearChoice(model, name) {
    const choices = { ...model.choices };
    [name, ...companionsOf(name)].forEach((item) => delete choices[item]);
    return { ...model, choices };
}

const masterOf = (model) => model.records.find((record) => record.id === model.masterId);
const othersOf = (model) => model.records.filter((record) => record.id !== model.masterId);

/** Returns the record that has the value to use when the user made no choice. */
function defaultSource(model, field) {
    const master = masterOf(model);
    const name = field.name;
    if (!field.canEdit) {
        return master;
    }
    if (OPT_OUT_FIELDS.includes(name)) {
        return [master, ...othersOf(model)].find((record) => valueIn(record, name) === 'true') || master;
    }
    const prefix = addressOf(name);
    if (prefix) {
        // Use one full address. Parts of two addresses together are not a real address.
        const hasAddress = (record) => ADDRESS_PARTS.some((part) => valueIn(record, prefix + part) !== null);
        return hasAddress(master) ? master : othersOf(model).find(hasAddress) || master;
    }
    if (valueIn(master, name) !== null) {
        return master;
    }
    const ids = model.records.map((record) => record.id);
    return (
        othersOf(model).find((record) => {
            const value = valueIn(record, name);
            return value !== null && !(PARENT_FIELDS.includes(name) && ids.includes(value));
        }) || master
    );
}

/** Returns { source, value } for one field of the surviving record. */
export function resultFor(model, field) {
    const choice = field.canEdit ? model.choices[field.name] : null;
    if (choice && choice.source === TYPED) {
        return { source: TYPED, value: choice.value, isChosen: true };
    }
    const record = choice ? model.records.find((item) => item.id === choice.source) : defaultSource(model, field);
    return { source: record.id, value: valueIn(record, field.name), isChosen: Boolean(choice) };
}

/** Sorts a field into one of the three groups on the page. */
export function groupOf(model, field) {
    if (!field.canEdit) {
        return 'locked';
    }
    const first = valueIn(model.records[0], field.name);
    return model.records.every((record) => valueIn(record, field.name) === first) ? 'same' : 'different';
}

/** Returns only the values that are different from the surviving record now. */
export function changesFor(model) {
    const master = masterOf(model);
    const changes = {};
    model.fields.forEach((field) => {
        if (!field.canEdit) {
            return;
        }
        const result = resultFor(model, field);
        if (result.value !== valueIn(master, field.name)) {
            changes[field.name] = result.value;
        }
    });
    // A typed state or country must not travel with the old code.
    Object.keys(model.choices).forEach((name) => {
        if (model.choices[name].source === TYPED) {
            companionsOf(name).forEach((item) => {
                if (!model.choices[item]) {
                    delete changes[item];
                }
            });
        }
    });
    return changes;
}

/** Returns a message for each problem that stops the merge. */
export function problemsIn(model) {
    const problems = [];
    const ids = model.records.map((record) => record.id);
    model.fields.forEach((field) => {
        if (!field.canEdit) {
            return;
        }
        const { value } = resultFor(model, field);
        if (field.isRequired && value === null) {
            problems.push(`${field.label} must have a value.`);
        }
        if (value !== null && field.maxLength > 0 && value.length > field.maxLength) {
            problems.push(`${field.label} can have ${field.maxLength} characters or fewer.`);
        }
        if (PARENT_FIELDS.includes(field.name) && ids.includes(value)) {
            problems.push(`${field.label} points to a record in this merge. Clear it or select a different record.`);
        }
    });
    return problems;
}

/** Makes the request for Apex. */
export function requestFor(model, objectName, relations, redirects) {
    const versions = {};
    model.records.forEach((record) => {
        versions[record.id] = record.version;
    });
    return {
        objectName,
        masterId: model.masterId,
        removeIds: othersOf(model).map((record) => record.id),
        versions,
        values: changesFor(model),
        redirects,
        linkedObjects: relations
            .filter((relation) => !relation.problem)
            .map(({ objectName: child, fieldName }) => ({ objectName: child, fieldName }))
    };
}
