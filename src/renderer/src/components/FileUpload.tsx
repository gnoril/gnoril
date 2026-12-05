import React, { useRef } from 'react';
import { FiUpload } from 'react-icons/fi';
import './FileUpload.css';

interface FileUploadProps {
  onFileLoaded: (file: ArrayBuffer, fileName: string) => void;
}

export const FileUpload: React.FC<FileUploadProps> = ({ onFileLoaded }) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        if (e.target?.result) {
          onFileLoaded(e.target.result as ArrayBuffer, file.name);
        }
      };
      reader.readAsArrayBuffer(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    const isValidFile = file && (file.name.endsWith('.epub') || file.name.endsWith('.pdf'));
    if (isValidFile) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        if (ev.target?.result) {
          onFileLoaded(ev.target.result as ArrayBuffer, file.name);
        }
      };
      reader.readAsArrayBuffer(file);
    }
  };

  return (
    <div
      className="upload-container"
      onClick={() => inputRef.current?.click()}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <input
        type="file"
        accept=".epub,.pdf"
        ref={inputRef}
        onChange={handleFileChange}
        style={{ display: 'none' }}
      />
      <div className="upload-content">
        <FiUpload size={48} className="upload-icon" />
        <h2>Upload Book</h2>
        <p>Drag & drop EPUB or PDF, or click to browse</p>
      </div>
    </div>
  );
};
