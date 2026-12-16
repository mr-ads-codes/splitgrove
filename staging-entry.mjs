import { productionLinkForLegacyUrl } from './staging-routing.mjs?v=2';

const destination = productionLinkForLegacyUrl(location.href);
if (destination) location.replace(destination);
else await import('./auth.mjs?v=12');
