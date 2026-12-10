# Location Tracking API Documentation

This document describes the REST API endpoints for tracking driver locations in the Ilehya Taxi service.

## Overview

The Location Tracking API provides endpoints for:
- Updating driver locations in real-time
- Retrieving current driver locations
- Getting location history for drivers
- Updating driver availability status
- Getting driver status information

All endpoints use JSON for request and response bodies and require proper authentication.

## Architecture (flux unifié)

REST et WebSocket partagent **le même chemin d'écriture** :

```
POST /api/location-tracking/update-location  ─┐
                                              ├─> LocationTrackingApiService
WS  /api/location/tracking (driverId)        ─┘        │
                                                       ├─> drivers.last_location
                                                       ├─> driver_location_history
                                                       └─> broadcaster WebSocket
                                                              │
                                              clients abonnés (mission active uniquement)
```

- `LocationTrackingApiService` écrit en base et appelle le `broadcaster` injecté au
  démarrage (`index.ts`).
- `LocationTrackingService` (WebSocket `/api/location/tracking`) implémente ce
  broadcaster et **filtre les destinataires par mission** : un client ne reçoit
  que les positions des chauffeurs avec lesquels il a une mission `accepted` ou
  `in_progress`.
- Le client WebSocket se connecte avec `?clientId=...` (et optionnellement
  `&driverId=...&missionId=...`) ; il peut aussi envoyer
  `{ "type": "track_driver", "driverId": "...", "missionId": "..." }` puis
  `{ "type": "stop_tracking", "driverId": "..." }`.
- Le chauffeur envoie directement sa position sur le WebSocket ; il reçoit un
  `location_ack`. Les deux voies alimentent le même historique.

Un endpoint supplémentaire sert la carte du client :
`GET /api/drivers/:driverId/location` (retourne la position nue, ou 204 si aucune
position connue).

## Base URL

```
/api/location-tracking
```

## Authentication

All endpoints require authentication through the standard authentication middleware.

## Endpoints

### 1. Update Driver Location

**POST** `/api/location-tracking/update-location`

Update the current location of a driver.

**Request Body:**
```json
{
  "driverId": "string (required)",
  "latitude": "number (required)",
  "longitude": "number (required)",
  "accuracy": "number (optional)",
  "speed": "number (optional)"
}
```

**Response:**
```json
{
  "message": "Location updated successfully",
  "driverId": "string",
  "location": {
    "latitude": "number",
    "longitude": "number",
    "accuracy": "number",
    "speed": "number"
  }
}
```

**Status Codes:**
- 200: Success
- 400: Bad Request (missing or invalid parameters)
- 500: Internal Server Error

### 2. Get Driver Location

**GET** `/api/location-tracking/driver-location`

Get the current location of a specific driver.

**Query Parameters:**
- `driverId` (required): The ID of the driver

**Response:**
```json
{
  "driverId": "string",
  "location": {
    "latitude": "number",
    "longitude": "number",
    "accuracy": "number",
    "speed": "number",
    "timestamp": "ISO 8601 timestamp"
  }
}
```

**Status Codes:**
- 200: Success
- 400: Bad Request (missing driverId)
- 404: Driver not found
- 500: Internal Server Error

### 3. Get Driver Location History

**GET** `/api/location-tracking/driver-location-history`

Get the location history for a specific driver.

**Query Parameters:**
- `driverId` (required): The ID of the driver
- `limit` (optional, default: 50): Number of records to return (1-1000)
- `offset` (optional, default: 0): Number of records to skip

**Response:**
```json
{
  "driverId": "string",
  "history": [
    {
      "location": {
        "latitude": "number",
        "longitude": "number",
        "accuracy": "number",
        "speed": "number"
      },
      "created_at": "ISO 8601 timestamp"
    }
  ],
  "total": "number"
}
```

**Status Codes:**
- 200: Success
- 400: Bad Request (invalid parameters)
- 404: Driver not found
- 500: Internal Server Error

### 4. Update Driver Availability

**PATCH** `/api/location-tracking/availability`

Update the availability status of a driver.

**Request Body:**
```json
{
  "driverId": "string (required)",
  "isAvailable": "boolean (required)"
}
```

**Response:**
```json
{
  "message": "Driver availability updated to true/false",
  "driverId": "string",
  "isAvailable": "boolean"
}
```

**Status Codes:**
- 200: Success
- 400: Bad Request (missing or invalid parameters)
- 500: Internal Server Error

### 5. Get Driver Status

**GET** `/api/location-tracking/driver-status`

Get the current status of a specific driver.

**Query Parameters:**
- `driverId` (required): The ID of the driver

**Response:**
```json
{
  "driverId": "string",
  "status": {
    "isAvailable": "boolean",
    "isOnline": "boolean",
    "lastLocation": {
      "latitude": "number",
      "longitude": "number",
      "accuracy": "number",
      "speed": "number",
      "timestamp": "ISO 8601 timestamp"
    },
    "lastUpdated": "ISO 8601 timestamp",
    "activeMissions": "number"
  }
}
```

**Status Codes:**
- 200: Success
- 400: Bad Request (missing driverId)
- 404: Driver not found
- 500: Internal Server Error

## Database Schema

### Drivers Table

The `drivers` table includes additional columns for location tracking:
- `last_location`: JSONB field storing the latest location data
- `is_online`: Boolean indicating if the driver is currently online
- `is_available`: Boolean indicating if the driver is available for new bookings

### Driver Location History Table

The `driver_location_history` table stores historical location data:
- `id`: Primary key (auto-increment)
- `driver_id`: Foreign key referencing the drivers table
- `location`: JSONB field storing location data
- `created_at`: Timestamp when the location was recorded

## Error Handling

All endpoints return appropriate HTTP status codes and error messages:

- 400: Bad Request - Missing or invalid parameters
- 404: Not Found - Driver not found
- 500: Internal Server Error - Server-side error

Error responses follow this format:
```json
{
  "error": "Error message describing the issue"
}
```

## Rate Limiting

The API endpoints are subject to rate limiting to prevent abuse. The specific limits depend on the endpoint type and user authentication status.

## Example Usage

### Update Driver Location

```bash
curl -X POST http://localhost:3001/api/location-tracking/update-location \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{
    "driverId": "driver-123",
    "latitude": 48.8566,
    "longitude": 2.3522,
    "accuracy": 5,
    "speed": 30
  }'
```

### Get Driver Location

```bash
curl -X GET http://localhost:3001/api/location-tracking/driver-location \
  -H "Authorization: Bearer <token>" \
  -d "driverId=driver-123"
```

### Get Driver Status

```bash
curl -X GET http://localhost:3001/api/location-tracking/driver-status \
  -H "Authorization: Bearer <token>" \
  -d "driverId=driver-123"
```