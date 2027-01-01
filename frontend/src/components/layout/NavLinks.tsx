import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isAt, type FrameNav, type NavItem } from './nav';
import { rowClasses, tileClasses } from './navStyles';

export interface Waiting {
  count: number;
  label: string;
}

/** "Approvals (2)"; the words for what is waiting are for screen readers. */
const ItemName: React.FC<{ item: NavItem; waiting: Waiting }> = ({ item, waiting }) =>
  item.href === '/approvals' && waiting.count > 0 ? (
    <span title={`${waiting.count} ${waiting.label}`}>
      {item.name} ({waiting.count})<span className="sr-only"> {waiting.label}</span>
    </span>
  ) : (
    <span>{item.name}</span>
  );

export const TileLinks: React.FC<{ items: NavItem[]; place: 'rail' | 'bar'; waiting: Waiting }> = ({ items, place, waiting }) => {
  const { pathname } = useLocation();
  return (
    <>
      {items.map((item) => {
        const Icon = item.icon;
        const selected = isAt(pathname, item.href);
        return (
          <Link key={item.href} to={item.href} aria-current={selected ? 'page' : undefined} className={tileClasses(place, selected)}>
            <Icon className="h-[21px] w-[21px] shrink-0" strokeWidth={1.9} aria-hidden="true" />
            <ItemName item={item} waiting={waiting} />
          </Link>
        );
      })}
    </>
  );
};

/** The pages with no place of their own in the rail or bar, under their group names. */
export const GroupedLinks: React.FC<{
  groups: FrameNav['rest'];
  waiting: Waiting;
  onChoose: (event: React.MouseEvent) => void;
  /** The look of the card each group is on, in the phone's menu. */
  card?: string;
}> = ({ groups, waiting, onChoose, card }) => {
  const { pathname } = useLocation();
  return (
    <>
      {groups.map(({ label, items }) => (
        <div key={label} className={card ?? 'mt-3'}>
          <p className={`px-3 pb-1 text-sm ${card ? 'pt-2' : ''} font-semibold text-tx-secondary`}>{label}</p>
          {items.map((item) => {
            const Icon = item.icon;
            const selected = isAt(pathname, item.href);
            return (
              <Link
                key={item.href}
                to={item.href}
                onClick={onChoose}
                aria-current={selected ? 'page' : undefined}
                className={rowClasses(selected)}
              >
                <Icon className="h-5 w-5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                <ItemName item={item} waiting={waiting} />
              </Link>
            );
          })}
        </div>
      ))}
    </>
  );
};
