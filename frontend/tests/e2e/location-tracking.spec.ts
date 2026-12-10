import { test, expect } from '@playwright/test';

test.describe('Location Tracking E2E Tests', () => {
  test.beforeEach(async ({ page }) => {
    // Mock WebSocket connections
    await page.route('**/api/ws', (route) => {
      route.fulfill({
        status: 101,
        headers: {
          'Upgrade': 'websocket',
          'Connection': 'Upgrade',
        },
        body: '',
      });
    });

    // Mock API responses
    await page.route('**/api/taxi-bookings/client-missions', (route) => {
      route.fulfill({
        status: 200,
        body: JSON.stringify({
          missions: [
            {
              id: 'test-mission-1',
              status: 'in_progress',
              pickupAddress: 'Plateau, Abidjan',
              destinationAddress: 'Cocody, Abidjan',
              price: 5000,
              pickupTime: new Date(Date.now() + 3600000).toISOString(),
              clientPhoneNumber: '+2250701234567',
              driver: {
                id: 'test-driver-1',
                firstName: 'John',
                lastName: 'Doe',
                vehicle: {
                  brand: 'Toyota',
                  model: 'Corolla',
                  licensePlate: 'AB123CD',
                },
              },
            },
          ],
        }),
      });
    });
  });

  test('should display mission tracking page', async ({ page }) => {
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Check if page loads correctly
    await expect(page).toHaveTitle(/Suivi de votre mission/);
    await expect(page.getByRole('heading', { name: 'Suivi de votre mission' })).toBeVisible();
    
    // Check if mission details are displayed
    await expect(page.getByText('Mission de taxi')).toBeVisible();
    await expect(page.getByText('Plateau, Abidjan')).toBeVisible();
    await expect(page.getByText('Cocody, Abidjan')).toBeVisible();
    await expect(page.getByText('5000 XOF')).toBeVisible();
  });

  test('should show driver information', async ({ page }) => {
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Wait for driver info to load
    await expect(page.getByText('John Doe')).toBeVisible();
    await expect(page.getByText('Toyota Corolla')).toBeVisible();
    await expect(page.getByText('Plaque: AB123CD')).toBeVisible();
    
    // Check if call button is present
    await expect(page.getByRole('button', { name: 'Appeler' })).toBeVisible();
  });

  test('should display tracking map', async ({ page }) => {
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Check if map container is present
    const mapContainer = page.locator('[data-testid="map-container"]');
    await expect(mapContainer).toBeVisible();
    await expect(mapContainer).toHaveCSS('height', '500px');
    
    // Check if tracking button is present
    await expect(page.getByRole('button', { name: 'Suivre le chauffeur' })).toBeVisible();
  });

  test('should enable tracking when clicking follow button', async ({ page }) => {
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Click follow button
    await page.getByRole('button', { name: 'Suivre le chauffeur' }).click();
    
    // Check if button changes to stop tracking
    await expect(page.getByRole('button', { name: 'Arrêter le suivi' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Suivre le chauffeur' })).not.toBeVisible();
    
    // Check if status indicator changes
    await expect(page.getByText('Suivi en cours')).toBeVisible();
  });

  test('should show action buttons for in-progress mission', async ({ page }) => {
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Wait for mission to load
    await expect(page.getByText('En cours')).toBeVisible();
    
    // Check if action buttons are present
    await expect(page.getByRole('button', { name: 'Récupérer le client' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aller vers la destination' })).toBeVisible();
  });

  test('should handle mission actions', async ({ page }) => {
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Mock API response for action
    await page.route('**/api/taxi-bookings/missions/**/action', (route) => {
      route.fulfill({
        status: 200,
        body: JSON.stringify({ message: 'Action completed' }),
      });
    });
    
    // Click pickup client button
    await page.getByRole('button', { name: 'Récupérer le client' }).click();
    
    // Check if API was called
    const apiCall = page.waitForResponse(response => 
      response.url().includes('/api/taxi-bookings/missions') && 
      response.request().method() === 'PATCH'
    );
    await expect(apiCall).resolves.toBeTruthy();
  });

  test('should show time remaining for pending missions', async ({ page }) => {
    // Mock pending mission
    await page.route('**/api/taxi-bookings/client-missions', (route) => {
      route.fulfill({
        status: 200,
        body: JSON.stringify({
          missions: [
            {
              id: 'test-mission-1',
              status: 'pending',
              pickupAddress: 'Plateau, Abidjan',
              destinationAddress: 'Cocody, Abidjan',
              price: 5000,
              pickupTime: new Date(Date.now() + 3600000).toISOString(),
              clientPhoneNumber: '+2250701234567',
              driver: {
                id: 'test-driver-1',
                firstName: 'John',
                lastName: 'Doe',
                vehicle: {
                  brand: 'Toyota',
                  model: 'Corolla',
                  licensePlate: 'AB123CD',
                },
              },
            },
          ],
        }),
      });
    });
    
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Check if time remaining is displayed
    await expect(page.getByText('Dans 1h 0m')).toBeVisible();
    await expect(page.getByText('Le chauffeur est en route pour vous récupérer')).toBeVisible();
  });

  test('should handle errors gracefully', async ({ page }) => {
    // Mock API error
    await page.route('**/api/taxi-bookings/client-missions', (route) => {
      route.fulfill({
        status: 500,
        body: JSON.stringify({ error: 'Internal server error' }),
      });
    });
    
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Check if error message is displayed
    await expect(page.getByText('Failed to load mission details')).toBeVisible();
    
    // Check if retry button is present
    await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible();
  });

  test('should retry loading on retry button click', async ({ page }) => {
    let requestCount = 0;
    
    // Mock API with retry logic
    await page.route('**/api/taxi-bookings/client-missions', (route) => {
      requestCount++;
      if (requestCount === 1) {
        route.fulfill({
          status: 500,
          body: JSON.stringify({ error: 'Internal server error' }),
        });
      } else {
        route.fulfill({
          status: 200,
          body: JSON.stringify({
            missions: [
              {
                id: 'test-mission-1',
                status: 'in_progress',
                pickupAddress: 'Plateau, Abidjan',
                destinationAddress: 'Cocody, Abidjan',
                price: 5000,
                pickupTime: new Date(Date.now() + 3600000).toISOString(),
                clientPhoneNumber: '+2250701234567',
                driver: {
                  id: 'test-driver-1',
                  firstName: 'John',
                  lastName: 'Doe',
                  vehicle: {
                    brand: 'Toyota',
                    model: 'Corolla',
                    licensePlate: 'AB123CD',
                  },
                },
              },
            ],
          }),
        });
      }
    });
    
    await page.goto('/client/mission-tracking/test-mission-1');
    
    // Wait for error to appear
    await expect(page.getByText('Failed to load mission details')).toBeVisible();
    
    // Click retry button
    await page.getByRole('button', { name: 'Réessayer' }).click();
    
    // Wait for mission details to appear
    await expect(page.getByText('Mission de taxi')).toBeVisible();
  });
});

test.describe('Driver Location Sharing E2E Tests', () => {
  test.beforeEach(async ({ page }) => {
    // Mock WebSocket connections
    await page.route('**/api/ws', (route) => {
      route.fulfill({
        status: 101,
        headers: {
          'Upgrade': 'websocket',
          'Connection': 'Upgrade',
        },
        body: '',
      });
    });

    // Mock API responses
    await page.route('**/api/drivers/missions', (route) => {
      route.fulfill({
        status: 200,
        body: JSON.stringify({
          missions: [
            {
              id: 'test-mission-1',
              status: 'accepted',
              pickupAddress: 'Plateau, Abidjan',
              destinationAddress: 'Cocody, Abidjan',
              clientPhoneNumber: '+2250701234567',
              clientId: 'test-client-1',
            },
          ],
        }),
      });
    });
  });

  test('should display driver location sharing page', async ({ page }) => {
    await page.goto('/driver/location-sharing');
    
    // Check if page loads correctly
    await expect(page).toHaveTitle(/Partage de position/);
    await expect(page.getByRole('heading', { name: 'Partage de position' })).toBeVisible();
    
    // Check if active mission section is present
    await expect(page.getByText('Mission active')).toBeVisible();
    
    // Check if location sharing section is present
    await expect(page.getByText('Partage de position')).toBeVisible();
    
    // Check if live map section is present
    await expect(page.getByText('Position en temps réel')).toBeVisible();
  });

  test('should show active mission details', async ({ page }) => {
    await page.goto('/driver/location-sharing');
    
    // Wait for mission to load
    await expect(page.getByText('Plateau, Abidjan')).toBeVisible();
    await expect(page.getByText('Cocody, Abidjan')).toBeVisible();
    
    // Check if call button is present
    await expect(page.getByRole('button', { name: 'Contacter le client' })).toBeVisible();
  });

  test('should enable location sharing', async ({ page }) => {
    await page.goto('/driver/location-sharing');
    
    // Check if start sharing button is present
    await expect(page.getByRole('button', { name: 'Démarrer le partage' })).toBeVisible();
    
    // Click start sharing button
    await page.getByRole('button', { name: 'Démarrer le partage' }).click();
    
    // Check if button changes to stop sharing
    await expect(page.getByRole('button', { name: 'Arrêter le partage' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Démarrer le partage' })).not.toBeVisible();
    
    // Check if status indicator changes
    await expect(page.getByText('Partage actif')).toBeVisible();
  });

  test('should show live map with location updates', async ({ page }) => {
    await page.goto('/driver/location-sharing');
    
    // Check if map container is present
    const mapContainer = page.locator('[data-testid="map-container"]');
    await expect(mapContainer).toBeVisible();
    await expect(mapContainer).toHaveCSS('height', '400px');
    
    // Start sharing
    await page.getByRole('button', { name: 'Démarrer le partage' }).click();
    
    // Check if location information is displayed
    await expect(page.getByText('Latitude:')).toBeVisible();
    await expect(page.getByText('Longitude:')).toBeVisible();
  });

  test('should handle mission actions', async ({ page }) => {
    await page.goto('/driver/location-sharing');
    
    // Mock API response for action
    await page.route('**/api/drivers/missions/**', (route) => {
      route.fulfill({
        status: 200,
        body: JSON.stringify({ message: 'Action completed' }),
      });
    });
    
    // Wait for mission to load
    await expect(page.getByText('Mission active')).toBeVisible();
    
    // Click start mission button
    await page.getByRole('button', { name: 'Commencer la course' }).click();
    
    // Check if API was called
    const apiCall = page.waitForResponse(response => 
      response.url().includes('/api/drivers/missions') && 
      response.request().method() === 'PATCH'
    );
    await expect(apiCall).resolves.toBeTruthy();
  });

  test('should handle errors gracefully', async ({ page }) => {
    // Mock geolocation error
    await page.context().setGeolocationPermission({ state: 'denied' });
    
    await page.goto('/driver/location-sharing');
    
    // Check if start sharing button is present
    await expect(page.getByRole('button', { name: 'Démarrer le partage' })).toBeVisible();
    
    // Click start sharing button
    await page.getByRole('button', { name: 'Démarrer le partage' }).click();
    
    // Check if error message is displayed
    await expect(page.getByText('Location permission denied')).toBeVisible();
  });
});