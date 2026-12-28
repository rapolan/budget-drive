import React, { useEffect, useRef, useState } from 'react';
import type { Student } from '@/types';
import { shortAddress } from '@/utils/bookingTimes';
import { homeAddress, ownPickupAddress, type Pickup } from '@/utils/studentPickupAddress';
import { Choice, FIELD, LABEL } from './parts';

interface Props {
  student: Student;
  pickup: Pickup;
  /** Another lesson's address, when it isn't one of the student's own. */
  lastAddress: string | null;
  lastWords: string;
  onPickup: (pickup: Pickup) => void;
}

/** Where a lesson starts: the student's own places, the last one, or one that is typed. */
export const PickupChoice: React.FC<Props> = ({ student, pickup, lastAddress, lastWords, onPickup }) => {
  // What was typed is still there after looking at the other choices.
  const [typed, setTyped] = useState(pickup.place === 'other' ? pickup.address : '');
  const address = useRef<HTMLTextAreaElement>(null);
  const [toAddress, setToAddress] = useState(false);
  useEffect(() => {
    if (toAddress) address.current?.focus();
  }, [toAddress]);

  const home = homeAddress(student);
  const own = ownPickupAddress(student);
  const place = (which: Pickup['place'], title: string, at: string, text = shortAddress(at)) => (
    <Choice name="booking-pickup" title={title} text={text} checked={pickup.place === which} onChoose={() => onPickup({ place: which, address: at })} />
  );

  return (
    <fieldset className="mt-4 min-w-0">
      <legend className={LABEL}>Pickup</legend>
      <div className="overflow-hidden rounded-[20px] border border-edge-strong">
        {place('home', 'Home', home, home ? undefined : 'No address on file')}
        {own && place('saved', 'Usual pickup place', own)}
        {lastAddress && place('last', lastWords, lastAddress)}
        <Choice
          name="booking-pickup"
          title="Another place"
          text="Type an address"
          checked={pickup.place === 'other'}
          onChoose={() => {
            onPickup({ place: 'other', address: typed });
            setToAddress(true);
          }}
        />
        {pickup.place === 'other' && (
          <div className="px-3.5 pb-3.5">
            <textarea
              ref={address}
              aria-label="Address of the other place"
              placeholder="Street, city and ZIP code"
              rows={2}
              autoComplete="off"
              value={pickup.address}
              onChange={(e) => {
                setTyped(e.target.value);
                onPickup({ place: 'other', address: e.target.value });
              }}
              className={`${FIELD} resize-none py-2.5`}
            />
          </div>
        )}
      </div>
    </fieldset>
  );
};
