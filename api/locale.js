export default function handler(req, res) {
  const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
  const acceptLang = String(req.headers['accept-language'] || '').toLowerCase();

  const frenchCountries = [
    'FR', 'BE', 'MC', 'LU', 'CH', 'CA', 'SN', 'CI', 'CD', 'MG', 'CM',
    'BF', 'NE', 'ML', 'RW', 'TD', 'GN', 'BI', 'BJ', 'TG', 'CF', 'CG',
    'GA', 'DJ', 'KM', 'GQ', 'SC', 'VU', 'HT'
  ];

  const spanishCountries = [
    'ES', 'MX', 'CO', 'AR', 'PE', 'VE', 'CL', 'GT', 'EC', 'CU', 'BO',
    'DO', 'HN', 'PY', 'SV', 'NI', 'CR', 'PA', 'UY', 'PR'
  ];

  let detected = 'en';

  if (frenchCountries.includes(country) || acceptLang.startsWith('fr') || acceptLang.includes(',fr')) {
    detected = 'fr';
  } else if (spanishCountries.includes(country) || acceptLang.startsWith('es') || acceptLang.includes(',es')) {
    detected = 'es';
  }

  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).json({
    country: country || null,
    detectedLanguage: detected,
  });
}
