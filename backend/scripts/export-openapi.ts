import { writeFileSync } from 'node:fs';
import { buildOpenApiSpec } from '../src/docs/openapi';

const spec = buildOpenApiSpec();
writeFileSync('openapi.json', JSON.stringify(spec, null, 2), 'utf8');
console.log('OpenAPI spec exportée vers backend/openapi.json');
