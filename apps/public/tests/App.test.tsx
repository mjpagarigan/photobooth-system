import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import * as api from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/api')>();
  return {
    ...original,
    resolvePhoto: vi.fn(),
    fetchPhotoImage: vi.fn(),
    fetchPhotoDownload: vi.fn(),
  };
});

const token = 'A'.repeat(43);
const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

describe('public photo page', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', `/photo#${token}`);
    vi.stubGlobal(
      'Image',
      class {
        decode = () => Promise.resolve();
      },
    );
    vi.mocked(api.resolvePhoto).mockResolvedValue({
      status: 'ready',
      expiresAt: '2026-09-16T10:00:00.000Z',
      googleFormsUrl: null,
      recruitmentButtonText: 'Join a ministry',
    });
    vi.mocked(api.fetchPhotoImage).mockResolvedValue(jpeg);
    vi.mocked(api.fetchPhotoDownload).mockResolvedValue(jpeg);
  });

  it('gives the scrollable loading document a keyboard-reachable region', () => {
    vi.mocked(api.resolvePhoto).mockImplementation(() => new Promise(() => undefined));
    render(<App />);

    expect(screen.getByRole('main', { name: 'Loading photo' })).toHaveAttribute('tabindex', '0');
  });

  it('shows loading, then the heading, photo, and download action in reading order, and the Join a Ministry link', async () => {
    render(<App />);
    expect(screen.getByText('Your photo is almost ready')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /finished event collage/i })).toHaveAttribute(
      'src',
      expect.stringContaining('blob:'),
    );

    const heading = screen.getByRole('heading', { level: 1 });
    const photo = screen.getByRole('region', { name: 'Your finished photo' });
    const download = screen.getByRole('button', { name: 'Download photo' });
    expect(heading.compareDocumentPosition(photo)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(photo.compareDocumentPosition(download)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    const ministryLink = screen.getByRole('link', { name: /join a ministry/i });
    expect(ministryLink).toHaveAttribute(
      'href',
      'https://volunteer-management.ccf.org.ph/recruitment/form',
    );
    expect(ministryLink).toHaveAttribute('target', '_blank');
    expect(ministryLink).toHaveAttribute('rel', 'noopener noreferrer external');
    expect(api.resolvePhoto).toHaveBeenCalledTimes(1);
    expect(api.fetchPhotoImage).toHaveBeenCalledTimes(1);
  });

  it('downloads through the POST client without placing the token in the DOM', async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const { container } = render(<App />);
    const button = await screen.findByRole('button', { name: 'Download photo' });
    expect(container.textContent).not.toContain(token);
    fireEvent.click(button);
    await waitFor(() => expect(api.fetchPhotoDownload).toHaveBeenCalledTimes(1));
    fireEvent.click(button);
    await waitFor(() => expect(api.fetchPhotoDownload).toHaveBeenCalledTimes(2));
    expect(api.fetchPhotoDownload).toHaveBeenNthCalledWith(1, token);
    expect(api.fetchPhotoDownload).toHaveBeenNthCalledWith(2, token);
    expect(click).toHaveBeenCalledTimes(2);
  });

  it('keeps the download blob URL alive past 1000ms, shows download feedback, and revokes it on unmount', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const previewUrl = 'blob:https://photos.example.test/preview';
    const downloadUrl = 'blob:https://photos.example.test/download';
    const createObjectUrl = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce(previewUrl)
      .mockReturnValueOnce(downloadUrl);
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL');

    const { unmount } = render(<App />);
    const button = await screen.findByRole('button', { name: 'Download photo' });

    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(button);
        await Promise.resolve();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(createObjectUrl).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Download started. Check Downloads or Photos.')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Download photo' })).toBeEnabled();
      expect(revokeObjectUrl).not.toHaveBeenCalledWith(downloadUrl);

      unmount();
      expect(revokeObjectUrl).toHaveBeenCalledWith(downloadUrl);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders the snapshotted recruitment button text', async () => {
    vi.mocked(api.resolvePhoto).mockResolvedValue({
      status: 'ready',
      expiresAt: '2026-09-16T10:00:00.000Z',
      googleFormsUrl: 'https://example.org/serve',
      recruitmentButtonText: 'Serve with us 🙌',
    });

    render(<App />);
    expect(await screen.findByRole('link', { name: 'Serve with us 🙌' })).toHaveAttribute(
      'href',
      'https://example.org/serve',
    );
  });

  it('makes one fresh authenticated image POST for each explicit page retry', async () => {
    vi.mocked(api.fetchPhotoImage)
      .mockRejectedValueOnce(new api.PhotoApiError('Temporary failure.', true))
      .mockResolvedValueOnce(jpeg);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('img', { name: /finished event collage/i })).toBeVisible();
    expect(api.resolvePhoto).toHaveBeenCalledTimes(2);
    expect(api.fetchPhotoImage).toHaveBeenCalledTimes(2);
  });

  it('withholds download until the photo decodes and retries a broken image', async () => {
    const decode = vi
      .fn()
      .mockRejectedValueOnce(new Error('invalid JPEG'))
      .mockResolvedValue(undefined);
    vi.stubGlobal(
      'Image',
      class {
        decode = decode;
      },
    );
    render(<App />);
    const retry = await screen.findByRole('button', { name: /try again/i });
    expect(screen.queryByRole('button', { name: 'Download photo' })).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Download photo' })).toBeEnabled();
    fireEvent.error(screen.getByRole('img', { name: /finished event collage/i }));
    expect(screen.getByRole('button', { name: /try again/i })).toBeVisible();
  });

  it('fails closed without a well-shaped fragment token', async () => {
    window.history.replaceState(null, '', '/photo#not-a-token');
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'We could not open this photo.' }),
    ).toBeVisible();
    expect(api.resolvePhoto).not.toHaveBeenCalled();
  });
});
