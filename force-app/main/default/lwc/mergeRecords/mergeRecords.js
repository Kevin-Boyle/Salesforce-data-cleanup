import { LightningElement, api } from 'lwc';
import getFields from '@salesforce/apex/CleanupController.getFields';
import getRecords from '@salesforce/apex/CleanupController.getRecords';
import getRelations from '@salesforce/apex/CleanupController.getRelations';
import prepareMerge from '@salesforce/apex/CleanupController.prepareMerge';
import commitMerge from '@salesforce/apex/CleanupController.commitMerge';
import {
    TYPED,
    createModel,
    setMaster,
    chooseRecord,
    typeValue,
    clearChoice,
    resultFor,
    groupOf,
    changesFor,
    problemsIn,
    requestFor
} from 'c/mergeModel';
import { messageOf, recordUrl, showDate, countOf } from 'c/pageHelpers';

const LONG_TEXT = 255;
const NUMBER_TYPES = ['INTEGER', 'LONG', 'DOUBLE', 'CURRENCY', 'PERCENT'];
const INPUT_TYPES = { DATE: 'date', DATETIME: 'datetime', TIME: 'time' };

/** Compares records side by side, and merges them after the user confirms. */
export default class MergeRecords extends LightningElement {
    @api objectName;
    @api recordIds = [];
    @api suggestedId;
    @api canChange = false;

    model;
    relations = [];
    relationsAreLoading = true;
    redirects = [];
    showSame = false;
    showLocked = false;
    editing;
    isConfirming = false;
    isMerging = false;
    outcome;
    error;

    connectedCallback() {
        this.load();
    }

    async load() {
        this.error = undefined;
        this.model = undefined;
        try {
            const ids = [...this.recordIds];
            const [fields, records] = await Promise.all([
                getFields({ objectName: this.objectName }),
                getRecords({ objectName: this.objectName, ids })
            ]);
            this.model = createModel(fields, records, this.suggestedId || ids[0]);
            await this.loadRelations(ids);
        } catch (error) {
            this.error = messageOf(error);
        }
    }

    async loadRelations(ids) {
        this.relationsAreLoading = true;
        this.relations = [];
        let start = 0;
        while (start !== null && start !== undefined) {
            // Each page needs the start position from the page before it.
            // eslint-disable-next-line no-await-in-loop
            const page = await getRelations({ objectName: this.objectName, ids, start });
            this.relations = [...this.relations, ...page.relations];
            start = page.nextStart;
        }
        this.relationsAreLoading = false;
    }

    get columns() {
        return this.model.records.map((record) => ({
            id: record.id,
            name: record.name,
            url: recordUrl(record.id),
            isMaster: record.id === this.model.masterId
        }));
    }

    get columnCount() {
        return this.model.records.length + 2;
    }

    get groups() {
        const shown = [{ name: 'different', label: 'Different values' }];
        if (this.showSame) {
            shown.push({ name: 'same', label: 'Same values' });
        }
        if (this.showLocked) {
            shown.push({ name: 'locked', label: 'Salesforce sets these values' });
        }
        return shown.map((group) => ({
            ...group,
            rows: this.model.fields.filter((field) => groupOf(this.model, field) === group.name).map((field) => this.toRow(field))
        }));
    }

    toRow(field) {
        const result = resultFor(this.model, field);
        const isEditing = this.editing === field.name;
        return {
            name: field.name,
            label: field.label,
            canEdit: field.canEdit,
            radioName: `choice-${field.name}`,
            cells: this.model.records.map((record) => ({
                key: `${field.name}-${record.id}`,
                recordId: record.id,
                text: this.textOf(field, record.values[field.name], record) || '(blank)',
                className: record.values[field.name] ? 'value' : 'value value-blank',
                isUsed: result.source === record.id,
                tdClass: result.source === record.id && field.canEdit ? 'cell cell-used' : 'cell',
                label: `Use ${field.label} from ${record.name}`
            })),
            resultText: this.textOf(field, result.value) || '(blank)',
            isTyped: result.source === TYPED,
            isEditing,
            isChosen: result.isChosen,
            editor: isEditing ? this.editorFor(field, result.value) : null,
            editLabel: `Edit ${field.label}`
        };
    }

    editorFor(field, value) {
        const editor = { value: value === null ? '' : value, options: undefined };
        if (field.type === 'PICKLIST') {
            editor.isPicklist = true;
            editor.options = [{ label: '(blank)', value: '' }, ...field.choices];
        } else if (field.type === 'MULTIPICKLIST') {
            editor.isMultiple = true;
            editor.options = field.choices;
            editor.values = value ? value.split(';') : [];
        } else if (field.type === 'REFERENCE') {
            editor.isLookup = true;
            editor.lookupObject = field.lookupObject;
        } else if (field.type === 'BOOLEAN') {
            editor.isPicklist = true;
            editor.options = [
                { label: 'Yes', value: 'true' },
                { label: 'No', value: 'false' }
            ];
        } else if (field.type === 'TEXTAREA' || field.maxLength > LONG_TEXT) {
            editor.isLong = true;
        } else {
            editor.isText = true;
            editor.type = NUMBER_TYPES.includes(field.type) ? 'number' : INPUT_TYPES[field.type] || 'text';
            editor.step = editor.type === 'number' ? 'any' : undefined;
        }
        return editor;
    }

    /** Makes a value readable. A lookup shows the name of its record. */
    textOf(field, value, record) {
        if (value === null || value === undefined || value === '') {
            return '';
        }
        if (field.type === 'BOOLEAN') {
            return value === 'true' ? 'Yes' : 'No';
        }
        if (field.type === 'DATETIME') {
            return showDate(value);
        }
        if (NUMBER_TYPES.includes(field.type)) {
            return Number(value).toLocaleString(undefined, { maximumFractionDigits: 10 });
        }
        if (field.type === 'REFERENCE') {
            const source = record || this.model.records.find((item) => item.values[field.name] === value);
            return (source && source.names[field.name]) || value;
        }
        if (field.type === 'MULTIPICKLIST') {
            return value.split(';').join(', ');
        }
        return value;
    }

    get masterName() {
        return this.model.records.find((record) => record.id === this.model.masterId).name;
    }
    get removedNames() {
        return this.model.records
            .filter((record) => record.id !== this.model.masterId)
            .map((record) => record.name)
            .join(' and ');
    }
    get changeCount() {
        return Object.keys(changesFor(this.model)).length;
    }
    get linkedCount() {
        const removed = this.model.records.map((record) => record.id !== this.model.masterId);
        return this.relations.reduce(
            (total, relation) => total + (relation.counts || []).reduce((sum, count, i) => sum + (removed[i] ? count : 0), 0),
            0
        );
    }
    /** Tells the user what the merge will do. */
    get effects() {
        const redirected = this.redirects.length;
        const items = [
            `Record that stays: ${this.masterName}`,
            `Fields that change on it: ${this.changeCount}`,
            `Goes to the Recycle Bin: ${this.removedNames}`,
            `${countOf(this.linkedCount - redirected, 'linked record')} will move to the record that stays`
        ];
        if (redirected) {
            items.push(`${countOf(redirected, 'linked record')} will move to a different record that you selected`);
        }
        return items;
    }
    get problems() {
        return problemsIn(this.model);
    }
    get hasProblems() {
        return this.problems.length > 0;
    }
    get cannotContinue() {
        return !this.canChange || this.relationsAreLoading || this.hasProblems;
    }
    get outcomeClass() {
        return this.outcome.success ? 'outcome outcome-good' : 'outcome outcome-bad';
    }
    get survivorUrl() {
        return recordUrl(this.model.masterId);
    }
    get showCompare() {
        return this.model && !this.outcome;
    }
    get showLoading() {
        return !this.model && !this.error;
    }

    handleMaster(event) {
        this.model = setMaster(this.model, event.target.value);
        // The records that move are different now, so the old redirects are not correct.
        this.redirects = [];
        this.isConfirming = false;
    }
    handleChoice(event) {
        const { field, record } = event.target.dataset;
        this.model = chooseRecord(this.model, field, record);
        this.editing = undefined;
    }
    handleEdit(event) {
        this.editing = event.currentTarget.dataset.field;
    }
    handleTyped(event) {
        this.model = typeValue(this.model, event.target.dataset.field, event.detail.value);
    }
    handleMultiple(event) {
        this.model = typeValue(this.model, event.target.dataset.field, event.detail.value.join(';'));
    }
    handleLookup(event) {
        this.model = typeValue(this.model, event.target.dataset.field, event.detail.recordId);
    }
    handleEditDone() {
        this.editing = undefined;
    }
    handleReset(event) {
        this.model = clearChoice(this.model, event.currentTarget.dataset.field);
        this.editing = undefined;
    }
    handleShowSame(event) {
        this.showSame = event.target.checked;
    }
    handleShowLocked(event) {
        this.showLocked = event.target.checked;
    }
    handleRedirects(event) {
        this.redirects = event.detail;
    }
    handleContinue() {
        this.editing = undefined;
        this.isConfirming = true;
    }
    handleCancelConfirm() {
        this.isConfirming = false;
    }
    handleBack() {
        this.dispatchEvent(
            new CustomEvent('show', { detail: { view: 'duplicates', options: { objectName: this.objectName } } })
        );
    }

    async handleMerge() {
        this.isMerging = true;
        this.error = undefined;
        try {
            const request = requestFor(this.model, this.objectName, this.relations, this.redirects);
            const logId = await prepareMerge({ requestText: JSON.stringify(request) });
            this.outcome = await commitMerge({ logId });
            this.dispatchEvent(new CustomEvent('changed'));
        } catch (error) {
            this.error = messageOf(error);
        } finally {
            this.isMerging = false;
            this.isConfirming = false;
        }
    }

    handleTryAgain() {
        this.outcome = undefined;
        this.redirects = [];
        this.load();
    }
}
