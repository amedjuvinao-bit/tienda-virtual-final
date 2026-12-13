import React from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GmailConnectionCard from './GmailConnectionCard';
import { authorizeAdminGmail, disconnectAdminGmail } from '../../api/adminMailSettingsApi';
vi.mock('../../api/adminMailSettingsApi', () => ({ authorizeAdminGmail: vi.fn(), disconnectAdminGmail: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('Gmail connection', () => {
  it('explains pending setup and prevents a connection before configuration or saving', () => {
    const { rerender } = render(<GmailConnectionCard onReload={vi.fn()} onFeedback={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Conectar Gmail' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('pendiente');
    rerender(<GmailConnectionCard connection={{ available: true }} dirty onReload={vi.fn()} onFeedback={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Conectar Gmail' })).toBeDisabled();
  });
  it('opens the protected start link without a popup opener or Google credentials in the page', async () => {
    const popup = { opener: {}, location: {}, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(popup);
    const url = `https://api.example.com/api/admin/mail-settings/gmail/start?ticket=${'a'.repeat(64)}`;
    authorizeAdminGmail.mockResolvedValue({ url });
    const feedback = vi.fn();
    render(<GmailConnectionCard connection={{ available: true }} revision={3} onReload={vi.fn()} onFeedback={feedback} />);
    await userEvent.click(screen.getByRole('button', { name: 'Conectar Gmail' }));
    await waitFor(() => expect(popup.location.href).toBe(url));
    expect(popup.opener).toBeNull(); expect(authorizeAdminGmail).toHaveBeenCalledWith({ revision: 3 });
    expect(feedback).toHaveBeenCalledWith(expect.objectContaining({ type: 'info' }));
  });
  it('disconnects using the saved revision and reloads the current state', async () => {
    disconnectAdminGmail.mockResolvedValue({ ok: true }); const reload = vi.fn();
    render(<GmailConnectionCard connection={{ available: true, connected: true, email: 'owner@example.com' }} revision={4} onReload={reload} onFeedback={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Desconectar Gmail de la tienda' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(disconnectAdminGmail).toHaveBeenCalledWith({ revision: 4 });
  });
});
