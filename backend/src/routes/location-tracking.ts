import { Router, Request, Response } from 'express';
import { body, query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { locationTrackingApiService } from '../services/locationTrackingApi';
import { getDriverIdentity, requireDriverAuth } from '../middleware/driverAuth';

const router = Router();

// Update driver location (authenticated driver; driverId accepted for backward compat)
router.post('/update-location',
  requireDriverAuth,
  [
    body('driverId').optional().isString(),
    body('latitude').isFloat().withMessage('Valid latitude is required'),
    body('longitude').isFloat().withMessage('Valid longitude is required'),
    body('accuracy').optional().isFloat().withMessage('Valid accuracy is required'),
    body('speed').optional().isFloat().withMessage('Valid speed is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const authDriverId = getDriverIdentity(req)?.id;
      const driverId = authDriverId || req.body.driverId;
      if (!driverId) {
        return res.status(401).json({ error: 'Driver authentication required' });
      }

      const { latitude, longitude, accuracy, speed } = req.body;
      
      const result = await locationTrackingApiService.updateDriverLocation(driverId, {
        latitude,
        longitude,
        accuracy,
        speed
      });
      
      if (result.success) {
        res.json({ message: result.message, ...result.data });
      } else {
        res.status(400).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Update location error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver location
router.get('/driver-location',
  [
    query('driverId').notEmpty().withMessage('Driver ID is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { driverId } = req.query;
      
      const result = await locationTrackingApiService.getDriverLocation(driverId as string);
      
      if (result.success) {
        res.json(result.data);
      } else {
        res.status(404).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Get driver location error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver location history
router.get('/driver-location-history',
  [
    query('driverId').notEmpty().withMessage('Driver ID is required'),
    query('limit').optional().isInt({ min: 1, max: 1000 }).withMessage('Limit must be between 1 and 1000'),
    query('offset').optional().isInt({ min: 0 }).withMessage('Offset must be a positive number'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { driverId, limit, offset } = req.query;
      
      const result = await locationTrackingApiService.getDriverLocationHistory(
        driverId as string,
        {
          limit: limit ? parseInt(limit as string) : undefined,
          offset: offset ? parseInt(offset as string) : undefined
        }
      );
      
      if (result.success) {
        res.json({ ...result.data, total: result.data.pagination.total });
      } else {
        res.status(500).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Get driver location history error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Update driver availability
router.patch('/availability',
  [
    body('driverId').notEmpty().withMessage('Driver ID is required'),
    body('isAvailable').isBoolean().withMessage('Availability status is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { driverId, isAvailable } = req.body;
      
      const result = await locationTrackingApiService.updateDriverAvailability(driverId, isAvailable);
      
      if (result.success) {
        res.json({ message: result.message, ...result.data });
      } else {
        res.status(500).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Update driver availability error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get driver status
router.get('/driver-status',
  [
    query('driverId').notEmpty().withMessage('Driver ID is required'),
    validateRequest
  ],
  async (req: Request, res: Response) => {
    try {
      const { driverId } = req.query;
      
      const result = await locationTrackingApiService.getDriverStatus(driverId as string);
      
      if (result.success) {
        res.json(result.data);
      } else {
        res.status(404).json({ error: result.message });
      }
      
    } catch (error) {
      console.error('Get driver status error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// Get location tracking statistics
router.get('/stats', async (req: Request, res: Response) => {
  try {
    const result = await locationTrackingApiService.getLocationTrackingStats();
    
    if (result.success) {
      res.json(result.data);
    } else {
      res.status(500).json({ error: result.message });
    }
    
  } catch (error) {
    console.error('Get location tracking stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Clean up old location history (admin endpoint)
router.delete('/cleanup', async (req: Request, res: Response) => {
  try {
    const result = await locationTrackingApiService.cleanupOldLocationHistory();
    
    if (result.success) {
      res.json(result.data);
    } else {
      res.status(500).json({ error: result.message });
    }
    
  } catch (error) {
    console.error('Cleanup location history error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;