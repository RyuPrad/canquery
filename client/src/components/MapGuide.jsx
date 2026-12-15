import { useLang } from '../i18n.jsx';
import { MapIcon } from './Icons.jsx';

// The same editorial copy is part of the server HTML and the resource
// presentation returned on in-app visits. Field names stay as published.
export default function MapGuide({ guide, active, onOpen }) {
  const { lang, t } = useLang();
  return (
    <section data-cq-map-guide="" className="cq-card p-4 sm:p-5 space-y-3 min-w-0">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h2 className="text-lg font-display font-semibold">{t('map.guide_title')}</h2>
        <button type="button" className="btn btn-primary btn-sm gap-2 rounded-lg" onClick={onOpen}>
          <MapIcon size={15} />{t(active ? 'map.guide_jump' : 'map.guide_open')}
        </button>
      </div>
      <p className="text-sm leading-relaxed">{guide.directions[lang]}</p>
      <dl className="grid gap-3 sm:grid-cols-3 sm:gap-5 border-y border-base-content/10 py-3">
        {guide.fields.map(field => (
          <div className="min-w-0" key={field.name}>
            <dt className="font-mono text-xs font-semibold wrap-anywhere">{field.name}</dt>
            <dd className="mt-1 text-sm text-base-content/80 leading-relaxed">{field.description[lang]}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm leading-relaxed text-base-content/80">{guide.coverage[lang]}</p>
      <p className="text-xs text-base-content/65">
        {t('map.guide_checked')}{' '}<time dateTime={guide.reviewed}>{guide.reviewed}</time>
      </p>
    </section>
  );
}
