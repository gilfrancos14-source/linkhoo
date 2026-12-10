import bcrypt from 'bcrypt';

/**
 * Hash a password using bcrypt
 * @param password - Plain text password
 * @returns Promise<string> - Hashed password
 */
export async function hashPassword(password: string): Promise<string> {
  const saltRounds = 12; // Number of salt rounds for bcrypt
  return bcrypt.hash(password, saltRounds);
}

/**
 * Compare a plain text password with a hashed password
 * @param password - Plain text password
 * @param hashedPassword - Hashed password to compare against
 * @returns Promise<boolean> - True if passwords match, false otherwise
 */
export async function comparePassword(password: string, hashedPassword: string): Promise<boolean> {
  return bcrypt.compare(password, hashedPassword);
}

/**
 * Check if a password meets security requirements
 * @param password - Password to check
 * @returns boolean - True if password meets requirements, false otherwise
 */
export function isPasswordStrong(password: string): boolean {
  // Minimum length of 8 characters
  if (password.length < 8) {
    return false;
  }
  
  // Contains at least one uppercase letter
  if (!/[A-Z]/.test(password)) {
    return false;
  }
  
  // Contains at least one lowercase letter
  if (!/[a-z]/.test(password)) {
    return false;
  }
  
  // Contains at least one number
  if (!/[0-9]/.test(password)) {
    return false;
  }
  
  // Contains at least one special character
  if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
    return false;
  }
  
  return true;
}

/**
 * Generate a random password
 * @param length - Length of the password (default: 12)
 * @returns string - Random password
 */
export function generateRandomPassword(length: number = 12): string {
  const lowercase = 'abcdefghijklmnopqrstuvwxyz';
  const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const numbers = '0123456789';
  const special = '!@#$%^&*(),.?":{}|<>';
  
  const allChars = lowercase + uppercase + numbers + special;
  let password = '';
  
  // Ensure at least one character from each category
  password += lowercase.charAt(Math.floor(Math.random() * lowercase.length));
  password += uppercase.charAt(Math.floor(Math.random() * uppercase.length));
  password += numbers.charAt(Math.floor(Math.random() * numbers.length));
  password += special.charAt(Math.floor(Math.random() * special.length));
  
  // Fill the rest of the password with random characters
  for (let i = 4; i < length; i++) {
    password += allChars.charAt(Math.floor(Math.random() * allChars.length));
  }
  
  // Shuffle the password to ensure randomness
  return password.split('').sort(() => Math.random() - 0.5).join('');
}