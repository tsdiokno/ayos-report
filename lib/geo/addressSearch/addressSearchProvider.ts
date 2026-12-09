/**
 * The one place the street-search provider is chosen.
 *
 * Mirrors `lib/moderation/image/visionProvider.ts`: a blank switch takes the documented default,
 * an unknown value warns once and takes the default anyway, and an *unconfigured* active provider
 * is reported to the caller (never silently replaced by a different provider).
 */
import {
  ADDRESS_SEARCH_PROVIDER_IDS,
  type AddressSearchProvider,
  type AddressSearchProviderId,
} from './addressSearchContract';
import { geoapifyAddressSearchProvider } from './providers/geoapifySearch';
import { localAddressSearchProvider } from './providers/localSearch';
import { photonAddressSearchProvider } from './providers/photonSearch';

const DEFAULT_ADDRESS_SEARCH_PROVIDER_ID: AddressSearchProviderId = 'photon';

const PROVIDERS: Record<AddressSearchProviderId, AddressSearchProvider> = {
  photon: photonAddressSearchProvider,
  geoapify: geoapifyAddressSearchProvider,
  local: localAddressSearchProvider,
};

export function getConfiguredAddressSearchProviderId(): AddressSearchProviderId {
  const raw = (process.env.ADDRESS_SEARCH_PROVIDER || '').trim().toLowerCase();
  if (!raw) return DEFAULT_ADDRESS_SEARCH_PROVIDER_ID;

  const match = ADDRESS_SEARCH_PROVIDER_IDS.find((id) => id === raw);
  if (!match) {
    console.warn(
      `Unknown ADDRESS_SEARCH_PROVIDER "${raw}"; falling back to ${DEFAULT_ADDRESS_SEARCH_PROVIDER_ID}.`
    );
    return DEFAULT_ADDRESS_SEARCH_PROVIDER_ID;
  }
  return match;
}

export function resolveAddressSearchProvider(): AddressSearchProvider {
  return PROVIDERS[getConfiguredAddressSearchProviderId()];
}