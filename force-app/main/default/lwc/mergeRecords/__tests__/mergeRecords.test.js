import { createElement } from 'lwc';
import MergeRecords from 'c/mergeRecords';
import getFields from '@salesforce/apex/CleanupController.getFields';
import getRecords from '@salesforce/apex/CleanupController.getRecords';
import getRelations from '@salesforce/apex/CleanupController.getRelations';
import prepareMerge from '@salesforce/apex/CleanupController.prepareMerge';
import commitMerge from '@salesforce/apex/CleanupController.commitMerge';

jest.mock('@salesforce/apex/CleanupController.getFields', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CleanupController.getRecords', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CleanupController.getRelations', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CleanupController.prepareMerge', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/CleanupController.commitMerge', () => ({ default: jest.fn() }), { virtual: true });

const settle = async () => {
    for (let i = 0; i < 12; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};
const button = (element, label) => [...element.shadowRoot.querySelectorAll('lightning-button')].find((item) => item.label === label);

async function open(canChange = true) {
    getFields.mockResolvedValue([
        { name: 'Name', label: 'Name', type: 'STRING', canEdit: true, isRequired: true, maxLength: 80 },
        { name: 'Phone', label: 'Phone', type: 'PHONE', canEdit: true, isRequired: false, maxLength: 40 }
    ]);
    getRecords.mockResolvedValue([
        { id: 'a', name: 'Alpha', version: '1', values: { Name: 'Alpha', Phone: null }, names: {} },
        { id: 'b', name: 'Beta', version: '2', values: { Name: 'Beta', Phone: '55' }, names: {} }
    ]);
    // Two pages of linked records make sure that the page reads all of them.
    getRelations
        .mockResolvedValueOnce({ relations: [{ objectName: 'Contact', fieldName: 'AccountId', label: 'Contacts', counts: [1, 2], canRedirect: true }], nextStart: 45 })
        .mockResolvedValueOnce({ relations: [{ objectName: 'Case', fieldName: 'AccountId', label: 'Cases', counts: [0, 1], canRedirect: true }] });
    const element = createElement('c-merge-records', { is: MergeRecords });
    Object.assign(element, { objectName: 'Account', recordIds: ['a', 'b'], suggestedId: 'a', canChange });
    document.body.appendChild(element);
    await settle();
    return element;
}

describe('merge page', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        jest.resetAllMocks();
    });

    it('sends the choices after the user confirms', async () => {
        prepareMerge.mockResolvedValue('log1');
        commitMerge.mockResolvedValue({ success: true, message: 'The records are merged.' });
        const element = await open();
        button(element, 'Continue').click();
        await settle();
        expect(prepareMerge).not.toHaveBeenCalled();
        expect(element.shadowRoot.querySelector('.confirm').textContent).toContain('3 linked records will move');
        button(element, 'Merge now').click();
        await settle();
        const request = JSON.parse(prepareMerge.mock.calls[0][0].requestText);
        expect(request).toMatchObject({ masterId: 'a', removeIds: ['b'], values: { Phone: '55' } });
        expect(request.linkedObjects).toHaveLength(2);
        expect(commitMerge).toHaveBeenCalledWith({ logId: 'log1' });
        expect(element.shadowRoot.textContent).toContain('The records are merged.');
    });

    it('shows the message when a record changed, and does not merge', async () => {
        prepareMerge.mockRejectedValue({ body: { message: 'Beta changed after you opened this page.' } });
        const element = await open();
        button(element, 'Continue').click();
        await settle();
        button(element, 'Merge now').click();
        await settle();
        expect(commitMerge).not.toHaveBeenCalled();
        expect(element.shadowRoot.textContent).toContain('Beta changed');
    });

    it('does not let the user continue when changes are off', async () => {
        const element = await open(false);
        expect(button(element, 'Continue').disabled).toBe(true);
    });
});
