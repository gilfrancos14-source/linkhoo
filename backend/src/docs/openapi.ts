import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Express, Request, Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';

import { bootstrapSchema } from '../validations/auth';
import { marketSchema } from '../validations/common';
import { roomAvailableQuerySchema, roomCreateSchema, roomListQuerySchema, roomUpdateSchema } from '../validations/room';
import { reservationCreateSchema, reservationStatusSchema } from '../validations/reservation';
import { adminLoginSchema } from '../validations/admin';
import { reviewCreateSchema } from '../validations/review';
import { contactMessageSchema } from '../validations/contact';
import { newsletterSubscribeSchema } from '../validations/newsletter';
import { conversationCreateSchema, messageSendSchema } from '../validations/message';
import { gerantUpdateSchema } from '../validations/gerant';

type JsonSchema = Record<string, unknown>;

/** Convertit un schéma Zod v4 en JSON Schema compatible OpenAPI 3.1. */
function toSchema(schema: z.ZodTypeAny): JsonSchema {
  // io:'input' documente la forme attendue en entrée (avant .transform()/.default()).
  // C'est ce que le client doit envoyer — donc ce qu'on veut dans la doc.
  const json = z.toJSONSchema(schema as never, {
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchema;
  // $schema est inutile dans un composant OpenAPI.
  const { $schema: _ignored, ...rest } = json;
  return rest;
}

function ref(name: string) {
  return { $ref: `#/components/schemas/${name}` };
}

/**
 * Génère les paramètres de query OpenAPI depuis un schéma Zod objet.
 * Les filtres documentés suivent alors automatiquement la validation runtime
 * (zéro dérive). Les contraintes inter-champs (`.refine`) ne sont pas
 * représentables en JSON Schema : elles sont rappelées dans la description
 * de l'endpoint.
 */
function queryParameters(schema: z.ZodTypeAny): JsonSchema[] {
  const json = toSchema(schema) as {
    properties?: Record<string, Record<string, unknown>>;
    required?: string[];
  };
  const required = new Set(json.required ?? []);
  return Object.entries(json.properties ?? {}).map(([name, prop]) => ({
    name,
    in: 'query',
    required: required.has(name),
    ...(typeof prop.description === 'string' ? { description: prop.description } : {}),
    schema: prop,
  }));
}

/** Version du backend lue dans package.json (source de vérité unique). */
function backendVersion(): string {
  try {
    // src/docs → backend/package.json ; dist/docs → backend/package.json
    const pkgPath = resolve(__dirname, '..', '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const schemas: Record<string, JsonSchema> = {
  // Common
  Market: toSchema(marketSchema),
  // Auth
  AuthBootstrapRequest: toSchema(bootstrapSchema),
  // Rooms
  RoomCreateRequest: toSchema(roomCreateSchema),
  RoomUpdateRequest: toSchema(roomUpdateSchema),
  // Exposés pour la section « Schemas » de Swagger UI : les paramètres query des
  // endpoints rooms sont générés depuis ces mêmes schémas Zod (voir queryParameters),
  // donc aucune dérive possible entre les deux.
  RoomListQuery: toSchema(roomListQuerySchema),
  RoomAvailableQuery: toSchema(roomAvailableQuerySchema),
  // Reservations
  ReservationCreateRequest: toSchema(reservationCreateSchema),
  ReservationStatusUpdateRequest: toSchema(reservationStatusSchema),
  // Reviews / contact / newsletter
  ReviewCreateRequest: toSchema(reviewCreateSchema),
  ContactRequest: toSchema(contactMessageSchema),
  NewsletterSubscribeRequest: toSchema(newsletterSubscribeSchema),
  // Messages
  ConversationCreateRequest: toSchema(conversationCreateSchema),
  MessageSendRequest: toSchema(messageSendSchema),
  // Gerant / admin
  AdminLoginRequest: toSchema(adminLoginSchema),
  GerantUpdateRequest: toSchema(gerantUpdateSchema),
  // Generic responses
  ErrorResponse: {
    type: 'object',
    properties: { error: { type: 'string' } },
    required: ['error'],
  },
  HealthResponse: {
    type: 'object',
    properties: {
      status: { type: 'string', example: 'ok' },
      timestamp: { type: 'string', format: 'date-time' },
    },
    required: ['status', 'timestamp'],
  },
};

const errorResponse = {
  description: 'Erreur',
  content: { 'application/json': { schema: ref('ErrorResponse') } },
};

function jsonBody(schemaRef: ReturnType<typeof ref>, description = 'Corps de la requête') {
  return {
    required: true,
    description,
    content: { 'application/json': { schema: schemaRef } },
  };
}

function okJson(description: string, schema?: JsonSchema) {
  return {
    description,
    content: {
      'application/json': {
        schema: schema ?? { type: 'object', additionalProperties: true },
      },
    },
  };
}

const bearerAuth = [{ bearerAuth: [] }];
const adminCookieAuth = [{ adminCookie: [] }];

const tags = [
  { name: 'Health', description: 'Sonde de disponibilité' },
  { name: 'Auth', description: 'Authentification Clerk et bootstrap de rôle' },
  { name: 'Public - Rooms', description: 'Catalogue public des logements' },
  { name: 'Public - Content', description: 'Contenus publics (bannières, catégories, événements, tourisme, escapades)' },
  { name: 'Public - Discover/Reviews', description: 'Découverte et avis publics' },
  { name: 'Public - Misc', description: 'Newsletter, contact, géocodage, reçus, config, traductions' },
  { name: 'Client - Reservations', description: 'Réservations côté client' },
  { name: 'Client - Profile/Favorites', description: 'Profil client et favoris' },
  { name: 'Client - Messages/Reviews', description: 'Messagerie et avis côté client' },
  { name: 'Gerant - Rooms', description: 'Gestion des logements (gérant)' },
  { name: 'Gerant - Reservations', description: 'Gestion des réservations (gérant)' },
  { name: 'Gerant - Profile/Business', description: 'Profil gérant, premium, partenaires, payouts' },
  { name: 'Chauffeur', description: 'Espace chauffeur / taxi' },
  { name: 'Admin', description: 'Back-office administrateur' },
  { name: 'Webhooks', description: 'Webhooks de paiement (pawaPay, CinetPay) — appelés par les prestataires' },
];

/**
 * Registre déclaratif des endpoints.
 * Source de vérité pour la validation : les schémas Zod dans `src/validations/`.
 * Pour ajouter une route : ajouter un schéma (si besoin) puis une entrée ici.
 */
const paths: Record<string, unknown> = {
  '/api/health': {
    get: {
      tags: ['Health'],
      summary: 'Health check',
      responses: { 200: okJson('Service disponible', ref('HealthResponse') as unknown as JsonSchema) },
    },
  },

  // --- Auth ---
  '/api/auth/bootstrap': {
    post: {
      tags: ['Auth'],
      summary: 'Bootstrap du compte (client ou gérant)',
      security: bearerAuth,
      requestBody: jsonBody(ref('AuthBootstrapRequest')),
      responses: { 200: okJson('Compte créé ou déjà existant'), 400: errorResponse, 401: errorResponse, 403: errorResponse },
    },
  },
  '/api/auth/me': {
    get: {
      tags: ['Auth'],
      summary: 'Profil de l’utilisateur connecté',
      security: bearerAuth,
      responses: { 200: okJson('Utilisateur courant'), 401: errorResponse },
    },
  },

  // --- Public rooms ---
  '/api/public/rooms': {
    get: {
      tags: ['Public - Rooms'],
      summary: 'Lister les logements (public)',
      description: 'Filtres validés par `roomListQuerySchema` ; `prix_min` doit être ≤ `prix_max`.',
      parameters: queryParameters(roomListQuerySchema),
      responses: { 200: okJson('Liste paginée des logements') },
    },
  },
  '/api/public/rooms/available': {
    get: {
      tags: ['Public - Rooms'],
      summary: 'Logements disponibles pour un séjour',
      description:
        'Filtres validés par `roomAvailableQuerySchema` ; `depart` doit être strictement ' +
        'ultérieur à `arrivee`, et `prix_min` doit être ≤ `prix_max`.',
      parameters: queryParameters(roomAvailableQuerySchema),
      responses: { 200: okJson('Logements disponibles'), 400: errorResponse },
    },
  },
  '/api/public/rooms/popular': {
    get: {
      tags: ['Public - Rooms'],
      summary: 'Logements populaires',
      parameters: [{ name: 'market', in: 'query', schema: ref('Market') }],
      responses: { 200: okJson('Logements populaires') },
    },
  },
  '/api/public/rooms/{id}': {
    get: {
      tags: ['Public - Rooms'],
      summary: 'Détail d’un logement',
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { 200: okJson('Logement'), 404: errorResponse },
    },
  },

  // --- Public content ---
  '/api/public/categories': { get: { tags: ['Public - Content'], summary: 'Lister les catégories', responses: { 200: okJson('Catégories') } } },
  '/api/public/banners': { get: { tags: ['Public - Content'], summary: 'Lister les bannières', responses: { 200: okJson('Bannières') } } },
  '/api/public/events': { get: { tags: ['Public - Content'], summary: 'Lister les événements', responses: { 200: okJson('Événements') } } },
  '/api/public/tourism': { get: { tags: ['Public - Content'], summary: 'Lister les lieux touristiques', responses: { 200: okJson('Lieux touristiques') } } },
  '/api/public/escapades': { get: { tags: ['Public - Content'], summary: 'Lister les escapades', responses: { 200: okJson('Escapades') } } },

  // --- Public discover/reviews/misc ---
  '/api/public/discover': { get: { tags: ['Public - Discover/Reviews'], summary: 'Recherche découverte', responses: { 200: okJson('Résultats découverte') } } },
  '/api/public/reviews/featured': { get: { tags: ['Public - Discover/Reviews'], summary: 'Avis mis en avant', responses: { 200: okJson('Avis') } } },
  '/api/public/geocode': { get: { tags: ['Public - Misc'], summary: 'Géocodage / recherche de lieu', parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }], responses: { 200: okJson('Résultats géocodage') } } },
  '/api/public/newsletter': { post: { tags: ['Public - Misc'], summary: 'Inscription newsletter', requestBody: jsonBody(ref('NewsletterSubscribeRequest')), responses: { 200: okJson('Inscrit'), 400: errorResponse } } },
  '/api/public/contact': { post: { tags: ['Public - Misc'], summary: 'Envoyer un message de contact', requestBody: jsonBody(ref('ContactRequest')), responses: { 200: okJson('Message reçu'), 400: errorResponse } } },
  '/api/public/config': { get: { tags: ['Public - Misc'], summary: 'Configuration publique (feature flags, marchés…)', responses: { 200: okJson('Config publique') } } },

  // --- Client reservations ---
  '/api/client/reservations': {
    get: { tags: ['Client - Reservations'], summary: 'Mes réservations', security: bearerAuth, responses: { 200: okJson('Liste des réservations'), 401: errorResponse } },
    post: { tags: ['Client - Reservations'], summary: 'Créer une réservation', security: bearerAuth, requestBody: jsonBody(ref('ReservationCreateRequest')), responses: { 201: okJson('Réservation créée'), 400: errorResponse, 401: errorResponse } },
  },
  '/api/client/reservations/{id}': {
    get: { tags: ['Client - Reservations'], summary: 'Détail d’une réservation', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: okJson('Réservation'), 404: errorResponse } },
  },
  '/api/client/reservations/{id}/cancel': {
    post: { tags: ['Client - Reservations'], summary: 'Annuler une réservation', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: okJson('Réservation annulée'), 400: errorResponse, 404: errorResponse } },
  },

  // --- Client profile/favorites/reviews/messages ---
  '/api/client/profile': {
    get: { tags: ['Client - Profile/Favorites'], summary: 'Mon profil client', security: bearerAuth, responses: { 200: okJson('Profil'), 401: errorResponse } },
    patch: { tags: ['Client - Profile/Favorites'], summary: 'Mettre à jour mon profil client', security: bearerAuth, responses: { 200: okJson('Profil mis à jour'), 400: errorResponse } },
  },
  '/api/client/favorites': {
    get: { tags: ['Client - Profile/Favorites'], summary: 'Mes favoris', security: bearerAuth, responses: { 200: okJson('Favoris'), 401: errorResponse } },
  },
  '/api/client/favorites/{id}': {
    post: { tags: ['Client - Profile/Favorites'], summary: 'Ajouter un favori', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: okJson('Ajouté') } },
    delete: { tags: ['Client - Profile/Favorites'], summary: 'Retirer un favori', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: okJson('Retiré') } },
  },
  '/api/client/reviews': {
    post: { tags: ['Client - Messages/Reviews'], summary: 'Créer un avis', security: bearerAuth, requestBody: jsonBody(ref('ReviewCreateRequest')), responses: { 201: okJson('Avis créé'), 400: errorResponse } },
  },
  '/api/client/messages/conversations': {
    get: { tags: ['Client - Messages/Reviews'], summary: 'Lister mes conversations', security: bearerAuth, responses: { 200: okJson('Conversations'), 401: errorResponse } },
    post: { tags: ['Client - Messages/Reviews'], summary: 'Créer/ouvrir une conversation', security: bearerAuth, requestBody: jsonBody(ref('ConversationCreateRequest')), responses: { 200: okJson('Conversation'), 400: errorResponse, 401: errorResponse } },
  },
  '/api/client/messages/conversations/{id}/messages': {
    post: { tags: ['Client - Messages/Reviews'], summary: 'Envoyer un message dans une conversation', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody(ref('MessageSendRequest')), responses: { 200: okJson('Message envoyé'), 400: errorResponse, 404: errorResponse } },
  },

  // --- Gerant rooms ---
  '/api/gerant/rooms': {
    post: { tags: ['Gerant - Rooms'], summary: 'Créer un logement', security: bearerAuth, requestBody: jsonBody(ref('RoomCreateRequest')), responses: { 201: okJson('Logement créé'), 400: errorResponse, 401: errorResponse } },
  },
  '/api/gerant/rooms/mine': {
    get: { tags: ['Gerant - Rooms'], summary: 'Mes logements (gérant)', security: bearerAuth, responses: { 200: okJson('Logements du gérant'), 401: errorResponse } },
  },
  '/api/gerant/rooms/{id}': {
    put: { tags: ['Gerant - Rooms'], summary: 'Mettre à jour un logement', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody(ref('RoomUpdateRequest')), responses: { 200: okJson('Logement mis à jour'), 400: errorResponse, 404: errorResponse } },
    delete: { tags: ['Gerant - Rooms'], summary: 'Supprimer un logement', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: okJson('Supprimé'), 404: errorResponse } },
  },
  '/api/gerant/rooms/{id}/toggle': {
    patch: { tags: ['Gerant - Rooms'], summary: 'Activer/désactiver la disponibilité', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: okJson('Disponibilité modifiée') } },
  },

  // --- Gerant reservations/profile ---
  '/api/gerant/reservations/{id}': {
    patch: { tags: ['Gerant - Reservations'], summary: 'Mettre à jour le statut d’une réservation', security: bearerAuth, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody(ref('ReservationStatusUpdateRequest')), responses: { 200: okJson('Statut mis à jour'), 400: errorResponse } },
  },
  '/api/gerant/profile': {
    get: { tags: ['Gerant - Profile/Business'], summary: 'Mon profil gérant', security: bearerAuth, responses: { 200: okJson('Profil gérant') } },
    patch: { tags: ['Gerant - Profile/Business'], summary: 'Mettre à jour mon profil gérant', security: bearerAuth, requestBody: jsonBody(ref('GerantUpdateRequest')), responses: { 200: okJson('Profil mis à jour'), 400: errorResponse } },
  },

  // --- Chauffeur ---
  '/api/chauffeur/auth/login': {
    post: { tags: ['Chauffeur'], summary: 'Connexion chauffeur', responses: { 200: okJson('Connecté'), 401: errorResponse } },
  },
  '/api/chauffeur/profile': {
    get: { tags: ['Chauffeur'], summary: 'Profil chauffeur connecté', security: bearerAuth, responses: { 200: okJson('Profil chauffeur'), 401: errorResponse } },
    patch: {
      tags: ['Chauffeur'],
      summary: 'Mettre à jour le profil chauffeur (informations personnelles)',
      security: bearerAuth,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                firstName: { type: 'string' },
                lastName: { type: 'string' },
                email: { type: 'string', format: 'email' },
                phoneNumber: { type: 'string' },
                address: { type: 'string' },
              },
            },
          },
        },
      },
      responses: { 200: okJson('Profil mis à jour'), 400: errorResponse, 409: errorResponse },
    },
  },
  '/api/chauffeur/documents': {
    get: {
      tags: ['Chauffeur'],
      summary: 'Lister mes documents de vérification avec URLs signées et statut détaillé',
      description: 'Retourne aussi `driverStatus` et `suspensionSource` (`document_rejection` | `admin` | `null`) pour adapter les messages côté chauffeur.',
      security: bearerAuth,
      responses: { 200: okJson('Documents chauffeur'), 401: errorResponse },
    },
  },
  '/api/chauffeur/documents/{type}': {
    post: {
      tags: ['Chauffeur'],
      summary: 'Remplacer un document (ré-upload + re-vérification)',
      description: 'Upload multipart (champ `file`, image ou PDF, max 5 Mo). Remplacement transactionnel : le document repasse en statut `pending` ; un chauffeur suspendu pour motif documentaire (`document_rejection`) repasse en `pending_verification`, une suspension manuelle (`admin`) reste active. Retourne `driverStatus` et `suspensionSource`.',
      security: bearerAuth,
      parameters: [
        {
          name: 'type',
          in: 'path',
          required: true,
          schema: { type: 'string', enum: ['face_photo', 'driver_license', 'carte_grise'] },
        },
      ],
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              properties: { file: { type: 'string', format: 'binary' } },
              required: ['file'],
            },
          },
        },
      },
      responses: { 200: okJson('Document remplacé'), 400: errorResponse, 401: errorResponse },
    },
  },

  // --- Admin ---
  '/api/admin/login': {
    post: { tags: ['Admin'], summary: 'Connexion administrateur', requestBody: jsonBody(ref('AdminLoginRequest')), responses: { 200: okJson('Connecté (cookie admin posé)'), 401: errorResponse } },
  },
  '/api/admin/me': {
    get: { tags: ['Admin'], summary: 'Session admin courante', security: adminCookieAuth, responses: { 200: okJson('Admin courant'), 401: errorResponse } },
  },

  // --- Webhooks (documentation informative) ---
  '/api/webhooks/pawapay': {
    post: { tags: ['Webhooks'], summary: 'Webhook pawaPay (signature vérifiée)', description: 'Appelé par pawaPay. Signature HMAC sur le corps brut. Ne pas appeler manuellement.', responses: { 200: okJson('Accusé réception') } },
  },
  '/api/payments/cinetpay': {
    post: { tags: ['Webhooks'], summary: 'Webhook CinetPay (notification paiement)', description: 'Appelé par CinetPay (form-urlencoded). Ne pas appeler manuellement.', responses: { 200: okJson('Accusé réception') } },
  },
};

export function buildOpenApiSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Ilehya API',
      version: backendVersion(),
      description:
        "Documentation de l'API Ilehya (plateforme de location multi-marché).\n\n" +
        "## Surfaces\n" +
        "- `/api/public/*` : lecture publique (sans auth)\n" +
        "- `/api/client/*` : espace client (Bearer Clerk)\n" +
        "- `/api/gerant/*` : espace gérant (Bearer Clerk)\n" +
        "- `/api/chauffeur/*` : espace chauffeur\n" +
        "- `/api/admin/*` : back-office (cookie admin)\n\n" +
        "## Authentification\n" +
        "Les surfaces client/gérant utilisent un jeton Bearer émis par Clerk (`Authorization: Bearer <token>`).\n" +
        "L’admin utilise un cookie de session posé par `/api/admin/login`.\n\n" +
        "## Schémas\n" +
        "Les schémas de requête sont générés automatiquement depuis les validations Zod (`backend/src/validations/`). " +
        "La validation runtime et cette documentation partagent la même source de vérité.\n\n" +
        "## Alias legacy\n" +
        "Les anciennes routes plates (`/api/rooms`, `/api/reservations`, etc.) restent montées pour compatibilité et sont dépréciées " +
        "(voir en-têtes `Deprecation`/`Sunset`/`Link`). Préférer les surfaces canoniques ci-dessus.",
    },
    servers: [
      { url: `http://localhost:${process.env.PORT ?? '3001'}`, description: 'Développement local' },
    ],
    tags,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Jeton Clerk (session utilisateur).',
        },
        adminCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'admin_token',
          description: 'Cookie de session admin posé par POST /api/admin/login.',
        },
      },
      schemas,
    },
    paths,
  };
}

export function mountApiDocs(app: Express): void {
  if (process.env.NODE_ENV === 'production') return;
  if (process.env.ENABLE_API_DOCS === 'false') return;

  const spec = buildOpenApiSpec();

  app.get('/api-docs.json', (_req: Request, res: Response) => {
    res.json(spec);
  });

  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(spec, {
      customSiteTitle: 'Ilehya API Docs',
      swaggerOptions: {
        persistAuthorization: true,
        displayRequestDuration: true,
        docExpansion: 'list',
        filter: true,
        tagsSorter: 'alpha',
      },
    }),
  );

  console.log('[docs] Swagger UI disponible sur /api-docs (désactivé en production)');
}
