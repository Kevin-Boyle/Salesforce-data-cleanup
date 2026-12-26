import { LightningElement } from 'lwc';
import getSetup from '@salesforce/apex/SetupController.getSetup';
import saveSetup from '@salesforce/apex/SetupController.saveSetup';
import checkResearchKey from '@salesforce/apex/SetupController.checkResearchKey';
import { messageOf, showResult } from 'c/pageHelpers';

const FIELD_SETTINGS = [
    { name: 'accountLinkedInField', label: 'LinkedIn page on accounts', list: 'accountTextFields' },
    { name: 'contactLinkedInField', label: 'LinkedIn page on contacts', list: 'contactTextFields' },
    { name: 'alternateEmailField', label: 'Second email on contacts', list: 'contactEmailFields' }
];
const NUMBERS = ['activeDays', 'scanHour', 'researchLimit'];

/** Lets an administrator change the settings of the app. */
export default class SetupPage extends LightningElement {
    page;
    settings;
    isLoading = true;
    isBusy = false;
    hasChanges = false;
    keyResult;
    error;

    connectedCallback() {
        this.load();
    }

    async load() {
        try {
            this.page = await getSetup();
            this.settings = { ...this.page.settings };
            this.hasChanges = false;
            this.error = undefined;
        } catch (error) {
            this.error = messageOf(error);
        }
        this.isLoading = false;
    }

    get timeZone() {
        return this.page.timeZone;
    }
    get scanHour() {
        return this.settings.scanHour === null || this.settings.scanHour === undefined ? '' : String(this.settings.scanHour);
    }
    get hourOptions() {
        const hours = Array.from({ length: 24 }, (_, hour) => ({ label: `${String(hour).padStart(2, '0')}:00`, value: String(hour) }));
        return [{ label: 'Off', value: '' }, ...hours];
    }
    get fieldSettings() {
        return FIELD_SETTINGS.map(({ name, label, list }) => {
            const options = this.page[list];
            const value = this.settings[name] || '';
            const suggestion = value ? null : this.page.suggestions[name];
            const match = options.find((item) => item.value === suggestion);
            return {
                name,
                label,
                value,
                suggestion,
                options: [{ label: 'None', value: '' }, ...options],
                suggestionText: match ? `Use ${match.label}` : ''
            };
        });
    }
    get cannotSave() {
        return this.isBusy || !this.hasChanges;
    }

    change(name, value) {
        this.settings = { ...this.settings, [name]: value };
        this.hasChanges = true;
    }
    handleCheck(event) {
        this.change(event.target.dataset.name, event.target.checked);
    }
    handleValue(event) {
        const { name } = event.target.dataset;
        const { value } = event.detail;
        if (NUMBERS.includes(name)) {
            this.change(name, value === '' ? null : Number(value));
        } else {
            this.change(name, value || null);
        }
    }
    handleSuggestion(event) {
        const { name, value } = event.currentTarget.dataset;
        this.change(name, value);
    }

    async handleSave() {
        this.isBusy = true;
        try {
            await saveSetup({ settings: { ...this.settings } });
            showResult(this, 'Saved', 'The settings are saved. The next scan uses them.');
            this.dispatchEvent(new CustomEvent('changed'));
            await this.load();
        } catch (error) {
            showResult(this, 'The settings were not saved', messageOf(error), 'error');
        } finally {
            this.isBusy = false;
        }
    }

    async handleCheckKey() {
        this.isBusy = true;
        this.keyResult = 'Checking…';
        try {
            this.keyResult = (await checkResearchKey()) || 'The key works.';
        } catch (error) {
            this.keyResult = messageOf(error);
        } finally {
            this.isBusy = false;
        }
    }
}
