import { Request, Response, NextFunction } from 'express';
import { validationResult } from 'express-validator';

/**
 * Middleware to validate request based on express-validator rules
 * @param req - Express request object
 * @param res - Express response object
 * @param next - Express next function
 */
export function validateRequest(req: Request, res: Response, next: NextFunction): void {
  const errors = validationResult(req);
  
  if (!errors.isEmpty()) {
    res.status(400).json({
      error: 'Validation failed',
      details: errors.array()
    });
    return;
  }
  
  next();
}

/**
 * Custom validation error class
 */
export class ValidationError extends Error {
  constructor(message: string, public details: any[] = []) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * Validate that a value is a valid UUID
 * @param value - Value to validate
 * @returns boolean - True if valid UUID, false otherwise
 */
export function isValidUUID(value: string): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  return uuidRegex.test(value);
}

/**
 * Validate that a value is a valid email address
 * @param value - Value to validate
 * @returns boolean - True if valid email, false otherwise
 */
export function isValidEmail(value: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(value);
}

/**
 * Validate that a value is a valid phone number
 * @param value - Value to validate
 * @returns boolean - True if valid phone number, false otherwise
 */
export function isValidPhoneNumber(value: string): boolean {
  // Simple phone number validation - can be enhanced based on specific requirements
  const phoneRegex = /^\+?[0-9\s\-\(\)]+$/;
  return phoneRegex.test(value) && value.replace(/\D/g, '').length >= 9;
}

/**
 * Validate that a value is a valid password
 * @param value - Value to validate
 * @returns boolean - True if valid password, false otherwise
 */
export function isValidPassword(value: string): boolean {
  // At least 8 characters, one uppercase, one lowercase, one number, one special character
  const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
  return passwordRegex.test(value);
}

/**
 * Validate that a value is a valid URL
 * @param value - Value to validate
 * @returns boolean - True if valid URL, false otherwise
 */
export function isValidURL(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate that a value is a valid date
 * @param value - Value to validate
 * @returns boolean - True if valid date, false otherwise
 */
export function isValidDate(value: string): boolean {
  return !isNaN(Date.parse(value));
}

/**
 * Validate that a value is a valid JSON string
 * @param value - Value to validate
 * @returns boolean - True if valid JSON, false otherwise
 */
export function isValidJSON(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sanitize input data
 * @param data - Data to sanitize
 * @returns Sanitized data
 */
export function sanitizeInput(data: any): any {
  if (typeof data !== 'object' || data === null) {
    return data;
  }
  
  const sanitized: any = Array.isArray(data) ? [] : {};
  
  for (const key in data) {
    if (data.hasOwnProperty(key)) {
      const value = data[key];
      
      if (typeof value === 'string') {
        // Remove potentially harmful characters
        sanitized[key] = value.replace(/[<>]/g, '');
      } else if (typeof value === 'object') {
        sanitized[key] = sanitizeInput(value);
      } else {
        sanitized[key] = value;
      }
    }
  }
  
  return sanitized;
}