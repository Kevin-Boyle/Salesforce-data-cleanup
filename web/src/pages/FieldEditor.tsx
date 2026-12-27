import type { FieldInfo } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { useLoad } from '../hooks.ts';
import { RecordPicker } from '../ui.tsx';

const INPUT_TYPES: Record<string, string> = { email: 'email', phone: 'tel', url: 'text', date: 'date', int: 'number', double: 'number', currency: 'number', percent: 'number' };

/** Shows the correct input for the type of the field. The name is for records that the field points to. */
export function FieldEditor({ field, value, onChange }: { field: Pick<FieldInfo, 'label' | 'type' | 'choices' | 'maxLength' | 'lookupObject'>; value: string | null; onChange: (value: string | null, name?: string) => void }) {
    const shared = { 'aria-label': field.label, value: value ?? '', onChange: (event: { target: { value: string } }) => onChange(event.target.value || null) };
    if (field.type === 'boolean') {
        return <select {...shared} value={value ?? 'false'}><option value="true">Yes</option><option value="false">No</option></select>;
    }
    if (field.type === 'picklist') {
        return (
            <select {...shared}>
                <option value="">Empty</option>
                {field.choices?.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                {value && !field.choices?.some((choice) => choice.value === value) && <option value={value}>{value}</option>}
            </select>
        );
    }
    if (field.type === 'multipicklist') {
        const selected = value?.split(';') ?? [];
        return (
            <fieldset aria-label={field.label}>
                {field.choices?.map((choice) => (
                    <label key={choice.value} className="option">
                        <input type="checkbox" checked={selected.includes(choice.value)}
                            onChange={(event) => onChange((event.target.checked ? [...selected, choice.value] : selected.filter((item) => item !== choice.value)).join(';') || null)} /> {choice.label}
                    </label>
                ))}
            </fieldset>
        );
    }
    if (field.lookupObject === 'User') {
        return <OwnerPicker label={field.label} value={value} onChange={onChange} />;
    }
    if (field.lookupObject === 'Account' || field.lookupObject === 'Contact') {
        return (
            <>
                <RecordPicker objectName={field.lookupObject} label={`Find a record for ${field.label}`} onPick={(record) => onChange(record.id, record.name)} />
                {value && <button type="button" className="link" onClick={() => onChange(null)}>Clear</button>}
            </>
        );
    }
    if (field.type === 'textarea') {
        return <textarea {...shared} rows={3} maxLength={field.maxLength || undefined} />;
    }
    return <input {...shared} type={INPUT_TYPES[field.type] ?? 'text'} step={field.type === 'int' ? 1 : 'any'} maxLength={field.maxLength || undefined} />;
}

export function OwnerPicker({ label, value, onChange }: { label: string; value: string | null; onChange: (value: string | null, name?: string) => void }) {
    const { data } = useLoad(() => call('listOwners'), []);
    return (
        <select aria-label={label} value={value ?? ''} onChange={(event) => onChange(event.target.value || null, data?.find((owner) => owner.value === event.target.value)?.label)}>
            <option value="">Select a person</option>
            {data?.map((owner) => <option key={owner.value} value={owner.value}>{owner.label}</option>)}
        </select>
    );
}
