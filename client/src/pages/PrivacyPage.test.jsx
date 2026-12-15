import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';
import { LangProvider } from '../i18n.jsx';
import PrivacyPage from './PrivacyPage.jsx';

// Core page without any extension; src/enterprise/privacy.test.jsx covers accounts.
vi.mock('../extensions.js', () => ({ hostedPart: (_modules, fallback) => fallback }));

afterEach(() => {
  localStorage.clear();
});

test('discloses analytics collection and browser opt-outs in English', () => {
  render(<PrivacyPage />);
  expect(screen.getByRole('heading', { level: 1, name: 'Privacy and analytics' })).toBeInTheDocument();
  expect(screen.getByText(/exact text of completed searches/i)).toBeInTheDocument();
  expect(screen.getByText(/No session replay/i)).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Advertising' })).toBeNull();
  expect(screen.getByText(/Global Privacy Control/i)).toBeInTheDocument();
  expect(screen.getByText(/kept indefinitely/i)).toBeInTheDocument();
  expect(screen.getByText('No raw network addresses stored in product analytics.')).toBeInTheDocument();
  expect(screen.getByText(/hosting provider and Cloudflare process request information/)).toHaveTextContent('Browser analytics opt-outs do not prevent this necessary request processing');
  expect(screen.getByText(/Encrypted recovery copies/)).toHaveTextContent('Data removed from the live service may remain in a retained backup');
  expect(screen.queryByText(/Optional developer accounts/)).toBeNull();
  expect(screen.getByText(/Encrypted recovery copies/)).not.toHaveTextContent('account and usage records');
});

test('renders the full disclosure in French', () => {
  localStorage.setItem('cq-lang', 'fr');
  render(<LangProvider><PrivacyPage /></LangProvider>);
  expect(screen.getByRole('heading', { level: 1, name: 'Confidentialité et analytique' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Publicité' })).toBeNull();
  expect(screen.getByText(/texte exact des recherches/i)).toBeInTheDocument();
  expect(screen.getByText(/conservées indéfiniment/i)).toBeInTheDocument();
  expect(screen.getByText('Aucune adresse réseau brute conservée dans l’analytique produit.')).toBeInTheDocument();
  expect(screen.getByText(/L’hébergeur de CanQuery et Cloudflare/)).toHaveTextContent('Le refus de l’analytique dans le navigateur n’empêche pas ce traitement nécessaire');
  expect(screen.getByText(/Des copies de récupération chiffrées/)).toHaveTextContent('Les données supprimées du service actif peuvent subsister');
  expect(screen.queryByText(/Les comptes facultatifs/)).toBeNull();
});

test('the recently viewed list can be cleared here as well', async () => {
  const { rememberView } = await import('../utils/recentlyViewed.js');
  rememberView({ kind: 'dataset', id: 'd1', title: { en: 'Building permits', fr: '' }, path: '/datasets/permits' });
  render(<PrivacyPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Clear recently viewed' }));
  expect(localStorage.getItem('cq-recent')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Clear recently viewed' })).toBeNull();
  const status = screen.getByText('Recently viewed list cleared.');
  expect(status).toHaveFocus();
});

test('with nothing viewed, the page says the list is empty', () => {
  render(<PrivacyPage />);
  expect(screen.getByText('Your recently viewed list is empty.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Clear recently viewed' })).toBeNull();
});
