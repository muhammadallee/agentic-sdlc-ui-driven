import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Select } from '../src/components/Select.tsx';

afterEach(cleanup);
const options = [{ value: 'dev', label: 'Development' }, { value: 'test', label: 'Test' }, { value: 'staging', label: 'Staging' }];
function show(disabled = false) {
  const onChange = vi.fn();
  const outside = vi.fn();
  render(<div onKeyDown={outside}><label htmlFor="env">Environment</label><Select id="env" value="test" options={options} onChange={onChange} disabled={disabled} /></div>);
  return { onChange, outside, box: screen.getByLabelText('Environment') };
}

describe('Select', () => {
  it('is named by its label and shows the chosen option', () => {
    const { box } = show();
    expect(box.getAttribute('role')).toBe('combobox');
    expect(box.textContent).toBe('Test');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('works from the keyboard alone', () => {
    const { box, onChange } = show();
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: 'Test' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('staging');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('jumps to an option by its first letters', () => {
    const { box, onChange } = show();
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.keyDown(box, { key: 'd' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('dev');
  });
  it('Escape closes only the list, not the dialog around it', () => {
    const { box, onChange, outside } = show();
    fireEvent.click(box);
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
  });
  it('does not open while disabled', () => {
    const { box } = show(true);
    fireEvent.click(box);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
