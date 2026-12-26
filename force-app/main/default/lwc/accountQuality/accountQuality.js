import { LightningElement, api } from 'lwc';
import getAccounts from '@salesforce/apex/AccountsController.getAccounts';
import reassign from '@salesforce/apex/AccountsController.reassign';
import removeAccounts from '@salesforce/apex/AccountsController.removeAccounts';
import { messageOf, showResult, showDate, gradeClass, recordUrl, countOf } from 'c/pageHelpers';

const PAGE_SIZE = 50;
const MAX_MERGE = 3;

/** Shows the grade of each account, and lets the user fix, merge or delete accounts. */
export default class AccountQuality extends LightningElement {
    @api canChange = false;
    filters = { grade: '', search: '', createdDays: '', sortBy: 'worst', inactiveOwner: false };
    pageNumber = 0;
    rows = [];
    total = 0;
    selectedIds = [];
    isLoading = true;
    isBusy = false;
    isReassigning = false;
    isDeleting = false;
    newOwnerId;
    notes = [];
    error;
    requestNumber = 0;
    timer;

    @api
    get options() {
        return this.filters;
    }
    set options(value) {
        const { grade = '', createdDays = '', creatorId, creatorName } = value || {};
        this.filters = { ...this.filters, grade, createdDays: String(createdDays), creatorId, creatorName };
    }

    connectedCallback() {
        this.load();
    }
    disconnectedCallback() {
        clearTimeout(this.timer);
    }

    gradeOptions = [{ label: 'All grades', value: '' }, ...['A', 'B', 'C', 'D', 'F'].map((value) => ({ label: value, value }))];
    createdOptions = [
        { label: 'Any time', value: '' },
        { label: 'Last 7 days', value: '7' },
        { label: 'Last 30 days', value: '30' },
        { label: 'Last 90 days', value: '90' }
    ];
    sortOptions = [
        { label: 'Lowest grade first', value: 'worst' },
        { label: 'Highest grade first', value: 'best' },
        { label: 'Newest first', value: 'newest' },
        { label: 'Name', value: 'name' }
    ];

    async load() {
        this.requestNumber += 1;
        const request = this.requestNumber;
        this.isLoading = true;
        const { grade, search, createdDays, sortBy, inactiveOwner, creatorId } = this.filters;
        try {
            const page = await getAccounts({
                filters: {
                    grade,
                    search,
                    creatorId,
                    sortBy,
                    inactiveOwner,
                    createdDays: createdDays ? Number(createdDays) : null,
                    pageNumber: this.pageNumber
                }
            });
            if (request === this.requestNumber) {
                this.rows = page.rows;
                this.total = page.total;
                this.selectedIds = [];
                this.error = undefined;
            }
        } catch (error) {
            if (request === this.requestNumber) {
                this.error = messageOf(error);
            }
        } finally {
            if (request === this.requestNumber) {
                this.isLoading = false;
            }
        }
    }

    get tableRows() {
        return this.rows.map((row) => ({
            ...row,
            url: recordUrl(row.id),
            gradeClass: gradeClass(row.grade),
            created: showDate(row.created),
            isSelected: this.selectedIds.includes(row.id),
            selectLabel: `Select ${row.name}`,
            ownerNote: row.ownerIsActive ? '' : 'Not active'
        }));
    }
    get creatorText() {
        return this.filters.creatorId ? `Created by ${this.filters.creatorName}` : '';
    }
    get countText() {
        return countOf(this.total, 'account');
    }
    get selectedText() {
        return `${this.selectedIds.length} selected`;
    }
    get hasSelection() {
        return this.selectedIds.length > 0;
    }
    get cannotAct() {
        return !this.canChange || !this.hasSelection || this.isBusy;
    }
    get cannotMerge() {
        return !this.canChange || this.isBusy || this.selectedIds.length < 2 || this.selectedIds.length > MAX_MERGE;
    }
    get cannotSaveOwner() {
        return !this.newOwnerId || this.isBusy;
    }
    get isEmpty() {
        return !this.isLoading && !this.error && this.rows.length === 0;
    }
    get allSelected() {
        return this.rows.length > 0 && this.selectedIds.length === this.rows.length;
    }
    get isFirstPage() {
        return this.pageNumber === 0;
    }
    get isLastPage() {
        return (this.pageNumber + 1) * PAGE_SIZE >= this.total;
    }
    get showPager() {
        return this.total > PAGE_SIZE;
    }
    get pageLabel() {
        return `Page ${this.pageNumber + 1} of ${Math.max(1, Math.ceil(this.total / PAGE_SIZE))}`;
    }

    changeFilter(change) {
        this.filters = { ...this.filters, ...change };
        this.pageNumber = 0;
        this.load();
    }
    handleFilter(event) {
        this.changeFilter({ [event.target.dataset.filter]: event.detail.value });
    }
    handleInactive(event) {
        this.changeFilter({ inactiveOwner: event.target.checked });
    }
    handleSearch(event) {
        const search = event.detail.value;
        clearTimeout(this.timer);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.timer = setTimeout(() => this.changeFilter({ search }), 300);
    }
    handleClearCreator() {
        this.changeFilter({ creatorId: undefined, creatorName: undefined });
    }
    handleSelect(event) {
        const { id } = event.target.dataset;
        this.selectedIds = event.target.checked
            ? [...this.selectedIds, id]
            : this.selectedIds.filter((item) => item !== id);
    }
    handleSelectAll(event) {
        this.selectedIds = event.target.checked ? this.rows.map((row) => row.id) : [];
    }
    handlePrevious() {
        this.pageNumber -= 1;
        this.load();
    }
    handleNext() {
        this.pageNumber += 1;
        this.load();
    }

    handleMerge() {
        this.dispatchEvent(
            new CustomEvent('show', {
                detail: { view: 'merge', options: { objectName: 'Account', recordIds: [...this.selectedIds] } }
            })
        );
    }
    handleReassignOpen() {
        this.isReassigning = true;
        this.isDeleting = false;
    }
    handleDeleteOpen() {
        this.isDeleting = true;
        this.isReassigning = false;
    }
    handleClose() {
        this.isReassigning = false;
        this.isDeleting = false;
        this.newOwnerId = undefined;
    }
    handleOwner(event) {
        this.newOwnerId = event.detail.recordId;
    }
    handleReassign() {
        this.act(() => reassign({ accountIds: [...this.selectedIds], ownerId: this.newOwnerId }), 'New owner');
    }
    handleDelete() {
        this.act(() => removeAccounts({ accountIds: [...this.selectedIds] }), 'In the Recycle Bin');
    }

    async act(action, text) {
        this.isBusy = true;
        try {
            const result = await action();
            this.notes = result.notes;
            showResult(this, 'Done', `${text}: ${countOf(result.changed, 'account')}.`, result.notes.length ? 'warning' : 'success');
            this.handleClose();
            this.dispatchEvent(new CustomEvent('changed'));
            await this.load();
        } catch (error) {
            showResult(this, 'Nothing was changed', messageOf(error), 'error');
        } finally {
            this.isBusy = false;
        }
    }
}
