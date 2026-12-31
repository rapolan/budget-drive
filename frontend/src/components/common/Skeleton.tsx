import React from 'react';

interface SkeletonProps {
  className?: string;
  variant?: 'text' | 'circular' | 'rectangular';
  width?: string | number;
  height?: string | number;
  animation?: 'pulse' | 'wave';
}

export const Skeleton: React.FC<SkeletonProps> = ({
  className = '',
  variant = 'text',
  width,
  height,
  animation = 'pulse',
}) => {
  const baseClasses = 'bg-surface3';
  const animationClasses = animation === 'pulse' ? 'animate-pulse' : 'animate-shimmer';

  const variantClasses = {
    text: 'rounded',
    circular: 'rounded-full',
    rectangular: 'rounded-lg',
  };

  const style: React.CSSProperties = {};
  if (width) style.width = typeof width === 'number' ? `${width}px` : width;
  if (height) style.height = typeof height === 'number' ? `${height}px` : height;

  return (
    <div
      className={`${baseClasses} ${animationClasses} ${variantClasses[variant]} ${className}`}
      style={style}
    />
  );
};

export const HomeSkeleton: React.FC = () => (
  <div className="space-y-6">
    <div>
      <Skeleton width="180px" height={34} className="mb-2" />
      <Skeleton width="240px" height={16} />
    </div>
    {[4, 3].map((rows) => (
      <div key={rows} className="page-card space-y-4 p-5">
        {[...Array(rows)].map((_, i) => (
          <Skeleton key={i} width="100%" height={40} />
        ))}
      </div>
    ))}
  </div>
);

