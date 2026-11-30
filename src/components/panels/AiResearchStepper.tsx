import { useEffect, useState } from 'react';
import { useMapDataStore } from '../../store/mapDataStore';
import { baseContent, domainOf, withFindings } from '../../services/aiFindings';
import { findingIcon } from '../../services/interests';
import type { AiFinding, DestinationAiResult } from '../../types/ai';
import { useI18n } from '../../i18n/context';
import { Icon } from '../ui/Icon';
import { InterestTags } from '../ui/InterestTags';
import { PhotoCredit } from '../ui/PhotoCredit';

interface AiResearchStepperProps {
  results: DestinationAiResult[];
  onClose: () => void;
}

export function AiResearchStepper({ results, onClose }: AiResearchStepperProps) {
  const { t } = useI18n();
  const updateDestination = useMapDataStore((s) => s.updateDestination);
  const setMainLocation = useMapDataStore((s) => s.setMainLocation);
  const [localResults, setLocalResults] = useState(results);
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const step = localResults[stepIndex];
  const count = localResults.length;
  if (!step || count === 0) return null;

  /** save the card to its destination (or the home base): the text, the photo and the link together */
  function addFinding(finding: AiFinding) {
    const current = useMapDataStore.getState().data;
    if (step.base) {
      const home = current?.mainLocation;
      if (!home) return;
      setMainLocation({ ...home, ...withFindings(baseContent(home), [finding]) });
    } else {
      const dest = current?.destinations.find((d) => d.id === step.destinationId);
      if (!dest) return;
      updateDestination(dest.id, withFindings(dest, [finding]));
    }
    setLocalResults((prev) =>
      prev.map((r, i) =>
        i === stepIndex
          ? { ...r, findings: r.findings.map((f) => (f.id === finding.id ? { ...f, added: true } : f)) }
          : r,
      ),
    );
  }

  return (
    <div className="vm-stepper-backdrop" onClick={onClose}>
      <div className="vm-stepper-content" onClick={(e) => e.stopPropagation()}>
        <div className="vm-stepper-header">
          <div>
            <span className="vm-stepper-counter">
              {t('stepper.counter', { current: stepIndex + 1, total: count })}
            </span>
            <h2>{step.destinationName}</h2>
            {step.base && (
              <span className="vm-grounded-chip vm-base-chip">
                <Icon name="home" size={16} />
                {t('base.label')}
              </span>
            )}
            {step.grounded && (
              <span className="vm-grounded-chip">
                <Icon name="travel_explore" size={16} />
                {t('ai.grounded')}
              </span>
            )}
          </div>
          <button type="button" className="vm-stepper-close" onClick={onClose} aria-label={t('detail.close')}>
            ✕
          </button>
        </div>

        <div className="vm-stepper-body">
          {step.status === 'error' ? (
            <p className="vm-import-error">{t('stepper.error', { error: step.error ?? '' })}</p>
          ) : step.findings.length === 0 ? (
            <p className="vm-stepper-empty">{t('stepper.nothing')}</p>
          ) : (
            <div className="vm-stepper-cards">
              {step.findings.map((finding) => (
                <div className="vm-stepper-card" key={finding.id}>
                  <div className="vm-stepper-card-photo">
                    {/* the icon stays under the photo, and shows when it does not load */}
                    <Icon name={findingIcon(finding.fits)} size={32} />
                    {finding.photo && (
                      <img
                        src={finding.photo.imageUrl}
                        alt={finding.photo.sourceTitle}
                        loading="lazy"
                        onError={(e) => (e.currentTarget.style.display = 'none')}
                      />
                    )}
                    {finding.photo?.credit && <PhotoCredit credit={finding.photo.credit} />}
                  </div>
                  <div className="vm-stepper-card-body">
                    {finding.name && <h3>{finding.name}</h3>}
                    <InterestTags fits={finding.fits} />
                    {finding.text && <p>{finding.text}</p>}
                    {finding.link && (
                      <a href={finding.link.url} target="_blank" rel="noopener noreferrer" title={finding.link.label}>
                        {domainOf(finding.link.url)} ↗
                      </a>
                    )}
                  </div>
                  <button
                    type="button"
                    className="vm-ai-add-btn"
                    disabled={finding.added}
                    onClick={() => addFinding(finding)}
                    aria-label={t(step.base ? 'stepper.addToBase' : 'stepper.addFinding', {
                      name: finding.name || finding.text,
                    })}
                  >
                    {finding.added ? t('stepper.added') : t('stepper.add')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="vm-stepper-nav">
          <button
            type="button"
            className="vm-btn-secondary"
            disabled={stepIndex === 0}
            onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
          >
            {t('stepper.back')}
          </button>
          <button
            type="button"
            className="vm-btn-secondary"
            disabled={stepIndex === count - 1}
            onClick={() => setStepIndex((i) => Math.min(count - 1, i + 1))}
          >
            {t('stepper.next')}
          </button>
        </div>
      </div>
    </div>
  );
}
