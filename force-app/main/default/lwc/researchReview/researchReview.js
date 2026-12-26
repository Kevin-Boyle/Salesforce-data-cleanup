import { LightningElement, api } from 'lwc';
import getLatestRun from '@salesforce/apex/ResearchController.getLatestRun';
import getResearch from '@salesforce/apex/ResearchController.getResearch';
import approveValues from '@salesforce/apex/ResearchController.approveValues';
import rejectValues from '@salesforce/apex/ResearchController.rejectValues';
import stopResearch from '@salesforce/apex/ResearchController.stopResearch';
import { messageOf, showResult, showDate, showDollars, recordUrl, countOf } from 'c/pageHelpers';

const PAGE_SIZE = 20;
const REFRESH_MS = 5000;

/** Shows the values that research found, with their sources, and saves the ones that a person approves. */
export default class ResearchReview extends LightningElement {
    @api canChange = false;
    @api canReview = false;
    run;
    accounts = [];
    total = 0;
    pageNumber = 0;
    // The changes that the user made on this page. The key is the ID of the researched value.
    edits = {};
    selections = {};
    isLoading = true;
    isBusy = false;
    isClosed = false;
    error;
    timer;

    connectedCallback() {
        this.isClosed = false;
        this.load();
    }
    disconnectedCallback() {
        this.isClosed = true;
        clearTimeout(this.timer);
    }

    async load() {
        clearTimeout(this.timer);
        try {
            const [run, page] = await Promise.all([getLatestRun(), getResearch({ pageNumber: this.pageNumber })]);
            this.run = run;
            this.accounts = page.accounts;
            this.total = page.total;
            this.error = undefined;
        } catch (error) {
            this.error = messageOf(error);
        }
        this.isLoading = false;
        if (this.isRunning && !this.isClosed) {
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            this.timer = setTimeout(() => this.load(), REFRESH_MS);
        }
    }

    get isRunning() {
        return Boolean(this.run && this.run.status === 'Running');
    }
    get runText() {
        const { status, accounts, completed, cost, spendingLimit, message, started } = this.run;
        const progress = `${completed} of ${countOf(accounts, 'account')}`;
        const money = `Cost: about ${showDollars(cost)} of the ${showDollars(spendingLimit)} limit.`;
        if (status === 'Running') {
            return `Research is running: ${progress} complete. ${money}`;
        }
        const ending = { Completed: 'Complete', Stopped: 'Stopped', Failed: 'Stopped by a problem' }[status];
        return `Your latest run, ${showDate(started)}: ${ending}, ${progress} complete. ${money} ${message || ''}`.trim();
    }
    get notesTitle() {
        return `${countOf(this.run.notes.length, 'account')} without a result`;
    }
    get isEmpty() {
        return !this.isLoading && !this.error && this.accounts.length === 0 && !this.isRunning;
    }

    get cards() {
        return this.accounts.map((account) => {
            const values = account.values.map((item) => this.toRow(item));
            const selected = values.filter((item) => item.isSelected);
            return {
                id: account.id,
                name: account.name,
                message: account.message,
                url: recordUrl(account.accountId),
                values,
                cannotApprove: !this.canChange || this.isBusy || selected.length === 0 || selected.some((item) => !item.value),
                cannotReject: !this.canReview || this.isBusy || selected.length === 0
            };
        });
    }

    toRow(item) {
        const value = this.valueOf(item);
        const link = /^https?:\/\//i.test(item.sourceUrl || '') ? item.sourceUrl : null;
        const hints = [];
        if (!item.value) {
            hints.push(`The source gives "${item.found}". Enter the value to save.`);
        }
        if (item.current) {
            hints.push('This replaces the value that the field has now.');
        }
        return {
            ...item,
            value,
            link,
            host: link ? new URL(link).host.replace(/^www\./, '') : '',
            isSelected: this.isSelected(item),
            isLong: item.type === 'TEXTAREA' && item.fieldName === 'Description',
            currentText: item.current || 'Empty',
            hint: hints.join(' '),
            selectLabel: `Select ${item.label}`,
            checkText: this.checkText(item, link)
        };
    }

    checkText(item, link) {
        if (!link) {
            return `From the contacts in Salesforce, ${showDate(item.foundOn)}`;
        }
        return item.quoteChecked
            ? `Quote found on the page, ${showDate(item.foundOn)}`
            : `From a search result, so the app could not check the quote, ${showDate(item.foundOn)}`;
    }

    valueOf(item) {
        return item.id in this.edits ? this.edits[item.id] : item.value || '';
    }

    /** At first, only values for empty fields are selected. The user must select a value that replaces another. */
    isSelected(item) {
        return item.id in this.selections ? this.selections[item.id] : Boolean(item.value) && !item.current;
    }

    get showPager() {
        return this.total > PAGE_SIZE;
    }
    get isFirstPage() {
        return this.pageNumber === 0;
    }
    get isLastPage() {
        return (this.pageNumber + 1) * PAGE_SIZE >= this.total;
    }
    get pageLabel() {
        return `Page ${this.pageNumber + 1} of ${Math.ceil(this.total / PAGE_SIZE)}`;
    }

    handleSelect(event) {
        this.selections = { ...this.selections, [event.target.dataset.id]: event.target.checked };
    }
    handleValue(event) {
        const { id } = event.target.dataset;
        this.edits = { ...this.edits, [id]: event.detail.value };
        this.selections = { ...this.selections, [id]: Boolean(event.detail.value) };
    }
    handlePrevious() {
        this.pageNumber -= 1;
        this.load();
    }
    handleNext() {
        this.pageNumber += 1;
        this.load();
    }

    handleApprove(event) {
        const card = this.cards.find((item) => item.id === event.target.dataset.id);
        const decisions = card.values
            .filter((item) => item.isSelected)
            .map(({ id, value, current }) => ({ valueId: id, value: String(value), current: current || null }));
        this.act(
            () => approveValues({ researchId: card.id, decisions }),
            `${card.name}: ${countOf(decisions.length, 'value')} saved.`
        );
    }
    handleReject(event) {
        const card = this.cards.find((item) => item.id === event.target.dataset.id);
        const valueIds = card.values.filter((item) => item.isSelected).map((item) => item.id);
        this.act(
            () => rejectValues({ researchId: card.id, valueIds }),
            `${card.name}: ${countOf(valueIds.length, 'value')} rejected.`
        );
    }
    handleStop() {
        this.act(() => stopResearch({ runId: this.run.id }), 'Research stops after the request that is in progress.');
    }

    async act(action, text) {
        this.isBusy = true;
        try {
            await action();
            showResult(this, 'Done', text);
            this.dispatchEvent(new CustomEvent('changed'));
            if (this.accounts.length === 1 && this.pageNumber > 0) {
                this.pageNumber -= 1;
            }
            await this.load();
        } catch (error) {
            showResult(this, 'Nothing was changed', messageOf(error), 'error');
        } finally {
            this.isBusy = false;
        }
    }
}
