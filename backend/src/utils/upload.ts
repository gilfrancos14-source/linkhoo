import multer from 'multer';
import path from 'path';
import { mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { localStorage } from '../db/storage';

/**
 * Configure multer for file uploads
 * @param bucket - Storage bucket ('images' or 'verification-docs')
 * @param maxFiles - Maximum number of files allowed
 * @returns multer middleware
 */
export function uploadFiles(bucket: 'images' | 'verification-docs', maxFiles: number = 1) {
  // Create upload directory if it doesn't exist
  const uploadDir = path.resolve(process.env.STORAGE_DIR || path.join(process.cwd(), 'storage'), bucket);
  
  if (!existsSync(uploadDir)) {
    mkdir(uploadDir, { recursive: true });
  }
  
  const storageEngine = multer.diskStorage({
    destination: async (req, file, cb) => {
      cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
      // Generate unique filename
      const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
      const ext = path.extname(file.originalname);
      cb(null, `${file.fieldname}-${uniqueSuffix}${ext}`);
    }
  });
  
  const fileFilter = (req: any, file: any, cb: any) => {
    // Accept images for 'images' bucket
    if (bucket === 'images') {
      if (file.mimetype.startsWith('image/')) {
        cb(null, true);
      } else {
        cb(new Error('Only image files are allowed'), false);
      }
    } 
    // Accept images and PDFs for 'verification-docs' bucket
    else if (bucket === 'verification-docs') {
      if (file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf') {
        cb(null, true);
      } else {
        cb(new Error('Only image files and PDFs are allowed'), false);
      }
    }
  };
  
  return multer({
    storage: storageEngine,
    fileFilter,
    limits: {
      fileSize: 5 * 1024 * 1024, // 5MB limit
      files: maxFiles
    }
  });
}

/**
 * Upload a single file to storage
 * @param bucket - Storage bucket
 * @param file - File object
 * @param filename - Custom filename (optional)
 * @returns Promise<{ path: string; fullPath: string }>
 */
export async function uploadFile(
  bucket: 'images' | 'verification-docs',
  file: Express.Multer.File,
  filename?: string
): Promise<{ path: string; fullPath: string }> {
  try {
    const fileName = filename || file.originalname;
    const result = await localStorage.from(bucket).upload(fileName, file.buffer, {
      contentType: file.mimetype,
      upsert: true
    });
    
    if (result.error) {
      throw new Error(result.error.message);
    }
    
    return {
      path: result.data.path,
      fullPath: result.data.fullPath
    };
  } catch (error) {
    console.error('File upload error:', error);
    throw error;
  }
}

/**
 * Upload multiple files to storage
 * @param bucket - Storage bucket
 * @param files - Array of file objects
 * @param prefix - Filename prefix (optional)
 * @returns Promise<Array<{ path: string; fullPath: string }>>
 */
export async function uploadFilesArray(
  bucket: 'images' | 'verification-docs',
  files: Express.Multer.File[],
  prefix?: string
): Promise<Array<{ path: string; fullPath: string }>> {
  const results = [];
  
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const customFilename = prefix ? `${prefix}-${i + 1}${path.extname(file.originalname)}` : undefined;
    const result = await uploadFile(bucket, file, customFilename);
    results.push(result);
  }
  
  return results;
}

/**
 * Delete file from storage
 * @param bucket - Storage bucket
 * @param filePath - File path to delete
 * @returns Promise<boolean>
 */
export async function deleteFile(bucket: 'images' | 'verification-docs', filePath: string): Promise<boolean> {
  try {
    const result = await localStorage.from(bucket).remove([filePath]);
    
    if (result.error) {
      console.error('File deletion error:', result.error);
      return false;
    }
    
    return true;
  } catch (error) {
    console.error('File deletion error:', error);
    return false;
  }
}

/**
 * Get public URL for file
 * @param bucket - Storage bucket
 * @param filePath - File path
 * @returns string - Public URL
 */
export function getPublicUrl(bucket: 'images' | 'verification-docs', filePath: string): string {
  const result = localStorage.from(bucket).getPublicUrl(filePath);
  return result.data.publicUrl;
}

/**
 * Create signed URL for private files
 * @param bucket - Storage bucket
 * @param filePath - File path
 * @param expiresIn - Expiration time in seconds
 * @returns Promise<string> - Signed URL
 */
export async function createSignedUrl(
  bucket: 'images' | 'verification-docs',
  filePath: string,
  expiresIn: number = 3600 // 1 hour default
): Promise<string> {
  try {
    const result = await localStorage.from(bucket).createSignedUrl(filePath, expiresIn);
    
    if (result.error) {
      throw new Error(result.error.message);
    }
    
    return result.data.signedUrl;
  } catch (error) {
    console.error('Signed URL creation error:', error);
    throw error;
  }
}