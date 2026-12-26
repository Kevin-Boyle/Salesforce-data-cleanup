import { LightningElement } from 'lwc';
import getSummary from '@salesforce/apex/CleanupController.getSummary';
import { messageOf } from 'c/pageHelpers';

const VIEWS = [
    { name: 'home', label: 'Home' },
    { name: 'duplicates', label: 'Duplicates' },
    { name: 'accounts', label: 'Account quality' },
    { name: 'research', label: 'Research' },
    { name: 'people', label: 'People' },
    { name: 'log', label: 'Change log' },
    { name: 'setup', label: 'Setup', isForAdministrator: true }
];

/** Shows one view at a time, and moves the user between views. */
export default class CleanupApp extends LightningElement {
    view = 'home';
    options = {};
    summary;
    error;

    connectedCallback() {
        this.loadSummary();
    }

    async loadSummary() {
        try {
            this.summary = await getSummary();
            this.error = undefined;
        } catch (error) {
            this.error = messageOf(error);
        }
    }

    get views() {
        const current = this.view === 'merge' ? 'duplicates' : this.view;
        const isAdministrator = Boolean(this.summary && this.summary.canAdminister);
        return VIEWS.filter((item) => isAdministrator || !item.isForAdministrator).map((item) => ({
            ...item,
            className: item.name === current ? 'nav-item nav-item-current' : 'nav-item',
            current: item.name === current ? 'page' : null
        }));
    }

    get isHome() {
        return this.view === 'home';
    }
    get isDuplicates() {
        return this.view === 'duplicates';
    }
    get isMerge() {
        return this.view === 'merge';
    }
    get isAccounts() {
        return this.view === 'accounts';
    }
    get isPeople() {
        return this.view === 'people';
    }
    get isLog() {
        return this.view === 'log';
    }
    get isResearch() {
        return this.view === 'research';
    }
    get isSetup() {
        return this.view === 'setup';
    }
    get canChange() {
        return Boolean(this.summary && this.summary.canReview && this.summary.changesEnabled);
    }
    get canReview() {
        return Boolean(this.summary && this.summary.canReview);
    }
    get showChangesOff() {
        return Boolean(this.summary && this.summary.canReview && !this.summary.changesEnabled);
    }

    handleNav(event) {
        this.show(event.currentTarget.dataset.view, {});
    }

    handleShow(event) {
        this.show(event.detail.view, event.detail.options || {});
    }

    handleChanged() {
        this.loadSummary();
    }

    show(view, options) {
        this.view = view;
        this.options = options;
        if (view === 'home') {
            this.loadSummary();
        }
    }
}
