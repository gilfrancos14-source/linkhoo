import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import DriverTrackingMap from '../../src/components/DriverTrackingMap';

// Mock WebSocket
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  send = vi.fn();
  close = vi.fn();
  onopen: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  onclose: (() => void) | null = null;
  readyState = 1; // OPEN

  constructor(_url: string) {
    MockWebSocket.instances.push(this);
    // Simulate connection success
    setTimeout(() => {
      this.onopen?.();
    }, 0);
  }
}

Object.defineProperty(globalThis, 'WebSocket', {
  value: MockWebSocket,
  writable: true,
  configurable: true,
});

globalThis.fetch = vi.fn();

vi.mock('leaflet', () => {
  const Icon = {
    Default: {
      prototype: { _getIconUrl: undefined as unknown },
      mergeOptions: vi.fn(),
    },
  };
  return { default: { Icon }, Icon };
});

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: ReactNode }) => <div data-testid="map-container">{children}</div>,
  TileLayer: () => <div>Tile Layer</div>,
  Marker: ({ children }: { children: ReactNode }) => <div data-testid="marker">Marker {children}</div>,
  Popup: ({ children }: { children: ReactNode }) => <div>Popup {children}</div>,
  useMap: () => ({
    setView: vi.fn(),
  }),
}));

describe('DriverTrackingMap', () => {
  const mockDriverId = 'driver123';
  const mockClientId = 'client456';
  const mockMissionId = 'mission789';

  beforeEach(() => {
    vi.clearAllMocks();
    MockWebSocket.instances = [];

    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        driverId: mockDriverId,
        latitude: 5.3277,
        longitude: -4.0331,
        timestamp: new Date().toISOString(),
        accuracy: 10,
        speed: 50,
      }),
    } as unknown as Response);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('should render map with initial center', async () => {
    render(<DriverTrackingMap driverId={mockDriverId} clientId={mockClientId} missionId={mockMissionId} />);

    expect(screen.getByTestId('map-container')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Arrêter le suivi' })).toBeInTheDocument();
    });
    expect(screen.getByText('Suivi en cours')).toBeInTheDocument();
  });

  it('should show tracking button when not tracking', () => {
    render(<DriverTrackingMap driverId={mockDriverId} missionId={mockMissionId} />);

    expect(screen.getByRole('button', { name: 'Suivre le chauffeur' })).toBeInTheDocument();
    expect(screen.getByText('Suivi arrêté')).toBeInTheDocument();
  });

  it('should show stop tracking button when tracking', async () => {
    render(<DriverTrackingMap driverId={mockDriverId} clientId={mockClientId} missionId={mockMissionId} />);

    const stopButton = await screen.findByRole('button', { name: 'Arrêter le suivi' });
    fireEvent.click(stopButton);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Suivre le chauffeur' })).toBeInTheDocument();
      expect(screen.getByText('Suivi arrêté')).toBeInTheDocument();
    });
  });

  it('should show status indicator', async () => {
    render(<DriverTrackingMap driverId={mockDriverId} clientId={mockClientId} missionId={mockMissionId} />);

    await waitFor(() => {
      expect(screen.getByText('Suivi en cours')).toBeInTheDocument();
    });
    const statusIndicators = document.querySelectorAll('.bg-green-500');
    expect(statusIndicators.length).toBeGreaterThan(0);
  });

  it('should handle WebSocket connection errors', async () => {
    class ErrorWebSocket extends MockWebSocket {
      constructor(url: string) {
        super(url);
        setTimeout(() => {
          this.onerror?.(new Event('error'));
        }, 0);
      }
    }
    Object.defineProperty(globalThis, 'WebSocket', { value: ErrorWebSocket, writable: true, configurable: true });

    render(<DriverTrackingMap driverId={mockDriverId} clientId={mockClientId} missionId={mockMissionId} />);

    await waitFor(() => {
      expect(screen.getByText('Suivi arrêté')).toBeInTheDocument();
      expect(screen.getByText('Failed to connect to tracking service')).toBeInTheDocument();
    });

    Object.defineProperty(globalThis, 'WebSocket', { value: MockWebSocket, writable: true, configurable: true });
  });

  it('should update map view when location changes', async () => {
    class UpdateWebSocket extends MockWebSocket {
      constructor(url: string) {
        super(url);
        setTimeout(() => {
          this.onopen?.();
          this.onmessage?.({
            data: JSON.stringify({
              type: 'location_update',
              driverId: mockDriverId,
              location: {
                driverId: mockDriverId,
                latitude: 5.3547,
                longitude: -3.9846,
                timestamp: new Date().toISOString(),
                accuracy: 15,
                speed: 60,
              },
            }),
          });
        }, 0);
      }
    }
    Object.defineProperty(globalThis, 'WebSocket', { value: UpdateWebSocket, writable: true, configurable: true });

    render(<DriverTrackingMap driverId={mockDriverId} clientId={mockClientId} missionId={mockMissionId} />);

    await waitFor(() => {
      expect(screen.getByText(/Position: 5.3547/)).toBeInTheDocument();
    });

    Object.defineProperty(globalThis, 'WebSocket', { value: MockWebSocket, writable: true, configurable: true });
  });

  it('should handle missing driver location', async () => {
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue(null),
    } as unknown as Response);

    render(<DriverTrackingMap driverId={mockDriverId} clientId={mockClientId} missionId={mockMissionId} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Arrêter le suivi' })).toBeInTheDocument();
    });
    expect(screen.getByText('Suivi en cours')).toBeInTheDocument();
    expect(screen.queryByText('Chauffeur en route')).not.toBeInTheDocument();
  });
});
