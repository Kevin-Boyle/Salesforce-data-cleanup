import { UserError } from '../salesforce/errors.ts';
import type { FieldDescribe } from '../salesforce/types.ts';
import type { App } from './app.ts';
import { saveKeyCommand } from './key.ts';
import type { Choice, Settings, Setup } from './types.ts';

const TEXT_TYPES = ['string', 'url', 'textarea'];

async function choicesFor(app: App, objectName: string, types: string[]): Promise<Choice[]> {
    return (await app.client.describe(objectName)).fields
        .filter((field: FieldDescribe) => field.custom && types.includes(field.type))
        .map((field) => ({ value: field.name, label: `${field.label} (${field.name})` }));
}

/** Suggests a field only if one field matches. */
function suggest(choices: Choice[], word: string): string | null {
    const found = choices.filter((choice) => choice.label.toLowerCase().replace(/[^a-z]/g, '').includes(word));
    return found.length === 1 ? found[0]!.value : null;
}

export async function readSetup(app: App): Promise<Setup> {
    const [accountTextFields, contactTextFields, contactEmailFields] = await Promise.all([
        choicesFor(app, 'Account', TEXT_TYPES), choicesFor(app, 'Contact', TEXT_TYPES), choicesFor(app, 'Contact', ['email'])
    ]);
    return {
        settings: app.store.settings(),
        suggestions: {
            accountLinkedInField: suggest(accountTextFields, 'linkedin'),
            contactLinkedInField: suggest(contactTextFields, 'linkedin'),
            alternateEmailField: suggest(contactEmailFields, '')
        },
        accountTextFields,
        contactTextFields,
        contactEmailFields,
        dataFile: app.store.file,
        saveKeyCommand: saveKeyCommand()
    };
}

export async function saveSetup(app: App, settings: Settings): Promise<void> {
    const setup = await readSetup(app);
    const checkField = (value: string | null, choices: Choice[]) => {
        if (value && !choices.some((choice) => choice.value === value)) {
            throw new UserError(`This field cannot be used: ${value}`);
        }
        return value || null;
    };
    if (!Number.isInteger(settings.activeDays) || settings.activeDays < 1 || settings.activeDays > 3650) {
        throw new UserError('Days for recent activity must be from 1 to 3650.');
    }
    if (!(settings.researchLimit > 0 && settings.researchLimit <= 1000)) {
        throw new UserError('Enter a research limit of more than 0 and not more than 1000 USD.');
    }
    app.store.saveSettings({
        changesEnabled: settings.changesEnabled === true,
        accountLinkedInField: checkField(settings.accountLinkedInField, setup.accountTextFields),
        contactLinkedInField: checkField(settings.contactLinkedInField, setup.contactTextFields),
        alternateEmailField: checkField(settings.alternateEmailField, setup.contactEmailFields),
        activeDays: settings.activeDays,
        researchEnabled: settings.researchEnabled === true,
        researchLimit: settings.researchLimit
    });
}
