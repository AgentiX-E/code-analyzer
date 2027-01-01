// @code-analyzer/web — the first-run overlay: three slides, a remembered dismissal, and the two URL switches
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Onboarding, {
  ONBOARDING_SLIDES,
  ONBOARD_STORAGE_KEY,
  dismissOnboarding,
  onboardingVisible,
} from '../components/Onboarding';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('onboarding storage and switches', () => {
  it('opens by default, stays closed once dismissed, and honours force and off', () => {
    const storage = { getItem: vi.fn(() => null) };
    expect(onboardingVisible('', storage)).toBe(true);
    expect(onboardingVisible('?onboard=force', storage)).toBe(true);
    expect(onboardingVisible('?onboard=off', storage)).toBe(false);
    const dismissed = { getItem: vi.fn(() => '1') };
    expect(onboardingVisible('', dismissed)).toBe(false);
    expect(onboardingVisible('?onboard=force', dismissed)).toBe(true);
    expect(onboardingVisible('', null)).toBe(true);
    const broken = {
      getItem: () => {
        throw new Error('storage disabled');
      },
    };
    expect(onboardingVisible('', broken)).toBe(true);
  });

  it('writes the dismissal and survives a storage that refuses to write', () => {
    const storage = { setItem: vi.fn() };
    dismissOnboarding(storage);
    expect(storage.setItem).toHaveBeenCalledWith(ONBOARD_STORAGE_KEY, '1');
    expect(() =>
      dismissOnboarding({
        setItem: () => {
          throw new Error('quota');
        },
      }),
    ).not.toThrow();
    expect(() => dismissOnboarding(null)).not.toThrow();
  });
  it('closes even when the browser exposes no storage at all', () => {
    vi.stubGlobal('localStorage', undefined);
    const onClose = vi.fn();
    render(<Onboarding onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('the onboarding overlay', () => {
  it('walks three slides with Next and Back, then closes on Start exploring', () => {
    const onClose = vi.fn();
    render(<Onboarding onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Welcome to Code Analyzer' })).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(screen.getByText(ONBOARDING_SLIDES[0]!.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByText(ONBOARDING_SLIDES[1]!.title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    expect(screen.getByText(ONBOARDING_SLIDES[2]!.title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start exploring' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ONBOARD_STORAGE_KEY)).toBe('1');
  });

  it('closes from Skip, from Escape and from the cited-tour button, remembering the dismissal', () => {
    const onClose = vi.fn();
    const onStartTour = vi.fn();
    const { unmount } = render(<Onboarding onClose={onClose} onStartTour={onStartTour} />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ONBOARD_STORAGE_KEY)).toBe('1');
    unmount();

    const second = vi.fn();
    const view = render(<Onboarding onClose={second} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(second).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'a' });
    expect(second).toHaveBeenCalledTimes(1);
    view.unmount();

    const third = vi.fn();
    const start = vi.fn();
    render(<Onboarding onClose={third} onStartTour={start} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Take the cited tour' }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(third).toHaveBeenCalledTimes(1);
  });
});
