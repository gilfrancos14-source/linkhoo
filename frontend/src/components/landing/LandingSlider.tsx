import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SLIDES } from './data';

export default function LandingSlider() {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % SLIDES.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [index]);

  const go = (next: number) => {
    setIndex((next + SLIDES.length) % SLIDES.length);
  };

  return (
    <section className="acc-slider" aria-roledescription="carrousel" aria-label={t('landing.slider.ariaLabel')}>
      <div className="acc-slider__bg" style={{ background: SLIDES[index] }} aria-hidden="true" />
      <div className="acc-container acc-slider__inner">
        <div className="acc-slider__content">
          <p className="acc-slider__eyebrow">{t('landing.slider.eyebrow')}</p>
          <h2 className="acc-slider__title">{t('landing.slider.title')}</h2>
          <p className="acc-slider__desc">
            {t('landing.slider.desc')}
          </p>
        </div>
      </div>


      <div className="acc-slider__dots">
        {SLIDES.map((_, slide) => (
          <button
            key={slide}
            type="button"
            className={`acc-slider__dot${slide === index ? ' acc-slider__dot--active' : ''}`}
            aria-label={t('landing.slider.slide', { index: slide + 1 })}
            aria-current={slide === index}
            onClick={() => go(slide)}
          />
        ))}
      </div>
    </section>
  );
}
