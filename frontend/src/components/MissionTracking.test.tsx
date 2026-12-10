import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import MissionTracking from '../../src/components/MissionTracking';

globalThis.fetch = vi.fn();

vi.mock('@clerk/clerk-react', () => ({
  useAuth: () => ({
    isSignedIn: true,
    user: { id: 'test-client-1' },
  }),
}));

// Isoler la carte (elle a son propre test)
vi.mock('../../src/components/DriverTrackingMap', () => ({
  default: () => <div data-testid="driver-map" />,
}));

describe('MissionTracking', () => {
  const mockMissionId = 'test-mission-1';
  const mockClientId = 'test-client-1';
  const mockDriverId = 'test-driver-1';

  const mockMissionData = {
    id: mockMissionId,
    status: 'in_progress' as const,
    pickupAddress: 'Plateau, Abidjan',
    destinationAddress: 'Cocody, Abidjan',
    price: 5000,
    pickupTime: new Date(Date.now() + 3600000).toISOString(),
    clientPhoneNumber: '+2250701234567',
    driver: {
      id: mockDriverId,
      firstName: 'John',
      lastName: 'Doe',
      vehicle: {
        brand: 'Toyota',
        model: 'Corolla',
        licensePlate: 'AB123CD',
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();

    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/api/taxi-bookings/client-missions')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ missions: [mockMissionData] }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('should render mission details', async () => {
    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    expect(screen.getByText('Chargement des détails de la mission...')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Mission de taxi')).toBeInTheDocument();
      expect(screen.getAllByText('En cours').length).toBeGreaterThan(0);
      expect(screen.getByText('Plateau, Abidjan')).toBeInTheDocument();
      expect(screen.getByText('Cocody, Abidjan')).toBeInTheDocument();
      expect(screen.getByText('5000 XOF')).toBeInTheDocument();
    });
  });

  it('should show driver information when available', async () => {
    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    await waitFor(() => {
      expect(screen.getByText('John Doe')).toBeInTheDocument();
      expect(screen.getByText('Toyota Corolla')).toBeInTheDocument();
      expect(screen.getByText('Plaque: AB123CD')).toBeInTheDocument();
    });
  });

  it('should show call driver button when driver is available', async () => {
    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Appeler/i })).toBeInTheDocument();
    });

    const mockWindowOpen = vi.fn();
    (window as unknown as { open: typeof window.open }).open = mockWindowOpen;

    fireEvent.click(screen.getByRole('button', { name: /Appeler/i }));
    expect(mockWindowOpen).toHaveBeenCalledWith('tel:+2250701234567', '_blank');
  });

  it('should show action buttons when mission is in progress', async () => {
    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Récupérer le client/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Aller vers la destination/i })).toBeInTheDocument();
    });
  });

  it('should handle mission action', async () => {
    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Récupérer le client/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Récupérer le client/i }));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        `/api/taxi-bookings/missions/${mockMissionId}/action`,
        expect.objectContaining({
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'pickup_client', driverId: mockDriverId }),
        })
      );
    });
  });

  it('should show time remaining for pending missions', async () => {
    const pendingMission = {
      ...mockMissionData,
      status: 'pending' as const,
      pickupTime: new Date(Date.now() + 3600000).toISOString(),
    };

    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/api/taxi-bookings/client-missions')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ missions: [pendingMission] }) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    await waitFor(() => {
      expect(screen.getByText(/Dans (1h 0m|59m)/)).toBeInTheDocument();
      expect(screen.getByText('Le chauffeur est en route pour vous récupérer')).toBeInTheDocument();
    });
  });

  it('should handle errors gracefully', async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(() =>
      Promise.reject(new Error('Failed to fetch'))
    );

    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    await waitFor(() => {
      expect(screen.getByText('Failed to load mission details')).toBeInTheDocument();
    });
  });

  it('should retry loading on retry button click', async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(() => Promise.reject(new Error('Failed to fetch')))
      .mockImplementation((url: string) => {
        if (url.includes('/api/taxi-bookings/client-missions')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ missions: [mockMissionData] }) });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      });

    render(<MissionTracking missionId={mockMissionId} clientId={mockClientId} />);

    await waitFor(() => {
      expect(screen.getByText('Failed to load mission details')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Réessayer/i }));

    await waitFor(() => {
      expect(screen.getByText('Mission de taxi')).toBeInTheDocument();
    });
  });
});
