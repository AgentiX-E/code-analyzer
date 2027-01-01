// @code-analyzer/web — the first-run onboarding overlay
//
// **A first screen that explains itself in three slides.** The overlay introduces the three questions the product
// answers - asking, seeing the graph, and being taught the code - and dismisses for good once read. Dismissal is
// stored in `localStorage`; `?onboard=force` shows it again and `?onboard=off` hides it without writing, so a test or
// a screenshot can ask for either state deterministically.

import React, { useCallback, useEffect, useState } from 'react';

export const ONBOARD_STORAGE_KEY = 'code-analyzer.onboarded';

export interface OnboardingSlide {
  readonly title: string;
  readonly body: string;
}

export const ONBOARDING_SLIDES: readonly OnboardingSlide[] = [
  {
    title: 'Ask in your own words',
    body: 'Type a question about the repository. Every answer carries the code blocks it came from, and the Evidence only switch shows the evidence with no model call.',
  },
  {
    title: 'See how the code connects',
    body: 'The graph is one database of files, symbols and the edges between them. Pick a node to see its neighbours, open a repository to scope the view, and search for any symbol.',
  },
  {
    title: 'Learn it step by step',
    body: 'Open the Learn tab for a cited tour of the repository: ordered steps, a quiz whose answer key is real evidence, and a diagram that reveals itself one step at a time.',
  },
];

/** Whether the overlay opens: `?onboard=force` always, `?onboard=off` never, otherwise only until dismissed. */
export function onboardingVisible(
  search: string,
  storage: Pick<Storage, 'getItem'> | null,
): boolean {
  const mode = new URLSearchParams(search).get('onboard');
  if (mode === 'force') return true;
  if (mode === 'off') return false;
  try {
    return storage?.getItem(ONBOARD_STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

/** Mark the overlay as read. Storage that refuses to write leaves the overlay dismissed for this page only. */
export function dismissOnboarding(storage: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(ONBOARD_STORAGE_KEY, '1');
  } catch {
    // A browser that refuses storage still closes the overlay; the next visit asks again.
  }
}

export interface OnboardingProps {
  readonly onClose: () => void;
  /** Open the Learn tab from the last slide. */
  readonly onStartTour?: () => void;
}

const Onboarding: React.FC<OnboardingProps> = ({ onClose, onStartTour }) => {
  const [index, setIndex] = useState(0);
  const slide = ONBOARDING_SLIDES[index]!;
  const last = index >= ONBOARDING_SLIDES.length - 1;

  const close = useCallback(() => {
    dismissOnboarding(typeof localStorage === 'undefined' ? null : localStorage);
    onClose();
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [close]);

  return (
    <div
      className="onboarding-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Code Analyzer"
    >
      <div className="onboarding-card">
        <p className="onboarding-progress">
          {index + 1} / {ONBOARDING_SLIDES.length}
        </p>
        <h2>{slide.title}</h2>
        <p className="onboarding-body">{slide.body}</p>
        <div className="onboarding-actions">
          <button type="button" className="secondary" onClick={close}>
            Skip
          </button>
          {index > 0 && (
            <button
              type="button"
              className="secondary"
              onClick={() => setIndex((current) => Math.max(0, current - 1))}
            >
              Back
            </button>
          )}
          {last ? (
            <>
              <button type="button" className="primary" onClick={close}>
                Start exploring
              </button>
              {onStartTour !== undefined && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    close();
                    onStartTour();
                  }}
                >
                  Take the cited tour
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={() =>
                setIndex((current) => Math.min(ONBOARDING_SLIDES.length - 1, current + 1))
              }
            >
              Next
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default Onboarding;
