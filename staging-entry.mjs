import { productionLinkForLegacyUrl } from './staging-routing.mjs';

const destination = productionLinkForLegacyUrl(location.href);
if (destination) location.replace(destination);
else await import('./auth.mjs?v=12');
